# GGD Phase 2.5F · Stress test cuối Phase 2

## Cấu hình và môi trường

Checkout tại `91a61fa20c51540447f745c27d1598d1877cb5c0` với thay đổi Phase 2.5E đang có trong working tree. Windows 11 Home build 26200, Ryzen 7 7435HS, 16 CPU logic, khoảng 15,69 GiB RAM, Node 24.11.1. Server và generator là hai tiến trình, cùng máy, qua WebSocket loopback. Các bài benchmark dùng seed 2025, compact JSON, compression off, metrics on. Browser và bài kiểm tra tương thích cũng chạy legacy. Khung online giữ arena 1280 × 720, 60 tick/s, 20 snapshot/s, input định kỳ 30 Hz, gửi sớm hữu hạn và interpolation 100 ms.

`benchmark:full` có 7 kịch bản, 5 mức client, 3 lần lặp, warm-up 10 giây và đo 60 giây. Preset gốc cooldown 1 giây và dùng legacy theo mặc định của generator. Suite nghiệm thu dùng 10/60/5 giây, compact theo thương lượng mặc định với browser hiện tại. Mỗi lượt tạo server mới, giữ cùng seed giữa lần lặp. Với PvP một client, tải có roster một người và thiếu đối thủ. Slow một client có cohort khỏe rỗng, toàn bộ chỉ số và cổng của cohort khỏe là N/A.

| Suite | Cấu hình đã chốt |
| --- | --- |
| Matrix | Idle, movement, PvE, PvP, projectile burst, churn, slow × 1/8/16/32/64 × 3 |
| Stress | 64 client, 1/4/8/16 socket slow, đo 64 giây, pause 150 ms xen với 20 giây, chu kỳ 28 giây. Bài 1/8 chạy burst và pause đồng thời, bài 4/16 chạy churn PvP và lệch 250 ms |
| Impairment | 8 và 64 client, PvP + churn, warm-up 3 giây, đo 20 giây. Độ trễ hai chiều theo bảng bên dưới |
| Soak A | 64 client PvP + early reconnect, hai kết nối đổi mỗi 2 giây, 1.800 giây |
| Soak B | Cùng tải A với 8 receiver pause lệch 250 ms, 25/25 ms ±5 ms, 1.800 giây |
| Soak C | Profile B, 7.200 giây |

| Profile | Uplink ms | Downlink ms | Jitter ms | Spike |
| --- | ---: | ---: | ---: | --- |
| Local | 0 | 0 | 0 | |
| Low | 25 | 25 | ±5 | |
| Moderate | 50 | 50 | ±15 | |
| High | 100 | 100 | ±15 | |
| Uplink-heavy | 100 | 25 | ±5 | |
| Downlink-heavy | 25 | 100 | ±5 | |
| Unstable | 25 | 75 | ±30 | +80 ms mỗi tin thứ 29 theo từng hướng |

Delay FIFO áp dụng lên JSON tại generator. Pause sử dụng `ws.pause()` để dừng đọc TCP. Clock browser và clock server chỉ dùng để đo các khoảng trong từng tiến trình. Số liệu throughput chính là payload UTF-8, còn `clientTcpInboundBytesPerSecond` đo byte sau upgrade ở socket đã nhận, gồm WebSocket framing và control frames. Header IP/TCP và retransmission ngoài rìa phép đo.

Các lane chạy đồng thời trên cùng host từ 19:36:34 giờ Việt Nam, mỗi lượt vẫn có server và generator riêng. Hai lượt soak, các bài tải, browser và automated tests có khoảng chồng nhau theo timestamp trong raw. Đối chiếu Phase 2.5E cần xét khả năng CPU và scheduler dùng chung, thời lượng, thời điểm capture và seed. Lượt PvP 64 đầu tiên cũng chồng một phần với kiểm thử chức năng Chrome/Node. Thời lượng và cấu hình của lượt lịch sử 2.5E là 2 giây warm-up, 20 giây đo, compact, compression off, seed 2025, cùng checkout gameplay và lớp đo server.

## Ngưỡng đã chốt trước khi đo

| Cổng | Điều kiện |
| --- | --- |
| Admission | ≤64 slot và ≤72 transport, kèm kiểm thử pending/HTTP 503 |
| Tần số | 59–61 Hz tick, 19–21 Hz snapshot, kể cả tải stress |
| Tick | Full p95 <10 ms, full p99 <16,67 ms, overrun ≤0,1% |
| Gap nhóm khỏe | Ordinary p99 <100 ms và max <250 ms. Impaired <250/500 ms, unstable <500/750 ms |
| Reliability | 0 disconnect ngoài kế hoạch, lỗi client, lỗi decode hoặc validation trong tải hợp lệ. Ngắt backlog có chủ đích và từ chối đúng sức chứa ghi riêng |
| Payload PvP 64 | ≤13,156 MiB/s, cao hơn tối đa 10% so với mốc trên 11,96 MiB/s của hai lượt compact Phase 2.5E |
| Resource | Cleanup về 0 theo scoped resource counters, tiến trình worker kết thúc. Kiểm tra queue theo ngữ nghĩa dự kiến trước khi gửi, có ngoại lệ một frame lớn khi queue rỗng |

Gap đo giữa hai snapshot nhận được trong cùng kết nối. Thời gian qua đợt reconnect được thống kê qua reconnect-to-welcome, gồm thời điểm từ khi bắt đầu lần churn. Slot-release là thời gian từ lúc server quan sát đóng đến khi bỏ slot. Thời gian client chưa quan sát close của socket đang pause có thể dài hơn latency reconnect được ghi.

## Dữ liệu và tổng hợp

Mỗi suite trong `benchmarks/results/phase25f/` lưu `manifest.json`, `summary.csv`, `summary.md`, `groups.json` và `groups.md`. `attempts/<run-id>/` giữ cấu hình, thời điểm bắt đầu/kết thúc, kết quả check, mẫu runtime và dữ liệu thô. Dải min–max và trung vị trong `groups.*` tính theo các lượt độc lập. Các phân vị trong từng lượt đọc từ ring có giới hạn. Min, max, count và mean của `Samples` bao quát cả cửa sổ, còn percentile dùng mẫu được giữ lại. Không cộng hoặc gộp trực tiếp các phân vị. Run hoàn tất có thể vi phạm ngưỡng, xem `failedChecks`. Lượt gián đoạn hay lỗi giữ trạng thái và nguyên nhân riêng.

Raw JSON chứa tốc độ tick, catch-up, scheduling, RTT, gap, các stage snapshot, CPU server và generator, timeline RSS/heap, event-loop lag, close/retry, teardown, đỉnh projectile, overflow, defeat/respawn và ring 32 callback bất thường. Quan sát RSS hữu hạn dùng để mô tả xu hướng trong phiên. Lượt load WebSocket thiếu Renderer, vì vậy underrun và action đến Canvas đo riêng qua browser probe. Action trace là dữ liệu thật của fixture probe, ghi các stage trên cùng clock server khi có đủ mốc.

## Sai phân loại trong harness slow receiver

Trong lượt `slow-64-1` đầu tiên, server ghi một backlog termination, nhóm khỏe không mất phiên, nhưng generator ghi một unexpected close ở cohort slow và dừng ở 63 phiên. Bài 4 slow cũng ghi 4 backlog termination, 4 unexpected close trong cohort slow và kết thúc phần đo ở 60 phiên. Khi resume, client có thể đọc snapshot cũ nằm trong bộ đệm trước sự kiện close. Dùng snapshot đó để xoá trạng thái “đã pause” làm mất phân loại và nhánh reconnect có chủ đích.

Ca tối thiểu dùng một server, một client đã join, `ws.pause()` trong 150 ms, gọi shutdown rồi resume. Đọc được ba snapshot cũ ở cả hai lần. Logic cũ ghi 0 expected và 1 unexpected. Logic đã sửa ghi 1 expected và 0 unexpected. Harness gửi một ping với nonce mới sau resume và chỉ xác nhận đã hồi phục khi nhận pong tương ứng. `tests/benchmark.test.mjs` giữ hồi quy này. Raw trước sửa giữ nguyên, các lượt chạy lại nằm trong lane `stress-pong`, `matrix-slow64-pong` và `soak-b-pong`. Gameplay, giao thức và chính sách gửi của server giữ cấu hình nghiệm thu đã chốt.

Một lượt `stress-pong/slow-4` ghi `write ECONNRESET` ở giai đoạn socket resume, cùng bốn backlog termination và bốn receiver đã join lại. Harness cuối giữ mã reset/pipe/stream-destroyed trong `pausedTransportErrors` khi đang chờ xác nhận hồi phục của receiver đã pause. Lỗi cùng mã ở socket thường vẫn tăng counter lỗi. Các lượt cuối có hậu tố `-final`. Overrun của lượt này là một chỉ số riêng, sáu tick trong 3.840 tick vượt budget.

## Churn, backpressure và giới hạn gameplay

- Bài early reconnect riêng chạy 15,012 giây ở 64 client compact PvP, thay đồng thời 8 client mỗi giây. Server ghi đúng 64 slot, đỉnh 72 transport, thu hồi trước callback 120 lần và nhận đủ 120 join mới. Không có retry, `SERVER_FULL`, HTTP 503 hoặc mất client khỏe. Reconnect p95 12,904 ms, slot-release p95 0,0056 ms và cleanup p95 0,0045 ms. Kiểm thử admission riêng cố ý giữ 64 pending và 8 transport đóng để quan sát HTTP 503 cùng 8 phản hồi `SERVER_FULL`.
- Bốn bài slow cuối thực hiện 3/12/24/48 lần pause cho 1/4/8/16 socket, có lần 150 ms và lần 20 giây. Số lần ngắt do backlog và số receiver join lại đều lần lượt là 1/4/8/16. Nhóm khỏe giữ gần 20 snapshot/s/client và không mất phiên. Đỉnh `bufferedAmount` trên socket trong các bài này nằm trong 50.422–65.462 byte. Kiểm thử biên queue xác nhận ngoại lệ khi queue rỗng và kiểm tra payload dự kiến lúc queue đang có dữ liệu.
- Burst legacy riêng chạy 15,004 giây với 64 client, payload snapshot 17,237 MiB/s, lượng nhận TCP ở client 17,289 MiB/s. P95 frame 17.671 byte, lớn nhất 52.002 byte. Quan sát 98 phi kiếm đồng thời và 24 overflow sự kiện. Burst compact đi cùng slow stress đạt 117 phi kiếm đồng thời và 69 overflow ở bài một receiver. Các fixture codec chạy trần 384 phi kiếm và các test ép overflow trên 128 event, kiểm HP authoritative và lọc hiệu ứng cũ. Số overflow ghi phần feedback tạm thời bị loại trong từng bài.
- Lượt probe Windows chủ động dừng một runner sau khi đã tạo attempt và xác nhận worker thoát theo IPC. Chạy lại cùng ID tạo một attempt `completed`, bản ghi trước giữ `interrupted`. Đây là kiểm thử resume riêng ngoài ma trận 105.

## Kết quả tải và các lượt trượt

Ma trận có đủ 105 ID được đo và có phép đo đạt cho từng ID. Tổng cộng có 123 lần đo, gồm 18 lần chạy lại với cùng lịch pause và 16 lần có cổng trượt. Báo cáo chi tiết theo từng lần thử và từng nhóm, gồm failed gate, min/max, trung vị và range, nằm trong [ma trận tổng hợp](../../benchmarks/results/phase25f/consolidated/matrix/groups.md), [CSV theo lượt](../../benchmarks/results/phase25f/consolidated/matrix/summary.csv) và [manifest](../../benchmarks/results/phase25f/consolidated/matrix/manifest.json). Bảng hiệu năng dưới đây chọn một phép đo cho mỗi ID theo thứ tự ưu tiên lần chạy lại và bản harness được sửa. Bảng tổng hợp raw giữ mọi lần thử, kể cả lần trượt.

Các lượt impairment 64 client high, uplink-heavy và downlink-heavy ban đầu ghi 3/1.200, 3/1.201 và 2/1.201 tick overrun. Chạy lại đúng cấu hình, cả ba đạt ngưỡng. Mọi kết quả và cấu hình nằm trong [impairment manifest](../../benchmarks/results/phase25f/consolidated/impairment/manifest.json).

Ở những callback bất thường đã ghi, wall time chủ yếu nằm trong fan-out. Ví dụ slow 64 lần 2 trước khi áp dụng kết quả chạy lại có một callback 62,57 ms, trong đó fan-out 61,76 ms và queue quan sát 0 byte. PvP 64 lượt 1 có full tick 28,29 ms, fan-out 27,56 ms và queue quan sát 0 byte. Các mẫu **định vị thời gian trong callback**. Chưa đủ dữ liệu để quy nguyên nhân cho GC, scheduling của Windows hay tranh chấp CPU. Phân vị và tỷ lệ overrun ở các lượt được chọn vẫn phải đạt ngưỡng đã chốt.

PvP 64 compact trong ma trận hiện tại đo 11,97–12,02 MiB/s, dưới trần 13,156 MiB/s. Phase 2.5E đo 11,90–11,96 MiB/s trong hai lượt 20 giây. So sánh giới hạn ở cùng mức client, mode, codec và seed, với thời lượng và hoạt động đồng thời trên host như đã ghi.

## Soak và xu hướng bộ nhớ

Soak A chạy 1.800,005 giây, ghi 1.796 lượt join lại, reconnect p95 13,992 ms và slot-release p95 0,0085 ms. Soak B ban đầu chạy 1.800,012 giây, ghi 1.828 lượt join lại, trong đó 256 lần sau ngắt backlog. Profile B có 520 lần pause và reconnect p95 86,964 ms tính qua cả churn và pause. Hai lượt ghi 0 disconnect ngoài lịch và cleanup về 0 trên các bộ đếm phiên, transport, action, event và phi kiếm. Gap khỏe tối đa lần lượt là 157,88 và 183,96 ms.

Các callback lớn nhất của hai worker khởi động gần nhau xảy ra quanh tick 54.873 và 54.876, với fan-out 82,04 và 83,10 ms, queue 0 byte. Một cặp khác xuất hiện quanh tick 29.449 và 29.451. Sự trùng thời điểm đáng kiểm tra khi đo lại trên host tách tải. Tỷ lệ full tick overrun của hai lượt vẫn trong giới hạn. Cặp số fan-out và callback là stage quan sát trong cùng callback, nguyên nhân gốc của các đột biến còn mở.

RSS server A/B đi từ khoảng 74,6 MiB đến 179,9/180,1 MiB. `heapTotal` A tăng 23,13→145,05 MiB và B tăng 22,13→144,80 MiB. `heapUsed` dao động và kết thúc 17,14/41,32 MiB. Đỉnh mẫu `heapUsed` tương ứng 59,87/48,83 MiB. Mẫu đầu sau khoảng 25 phút còn ở 127–128 MiB RSS, tăng bậc gần cuối. Phần tăng đồng thời với việc V8 mở rộng dung lượng heap cấp phát. Giữ quan sát này trong technical debt và đọc phép chẩn đoán sau GC trước khi diễn giải phần bộ nhớ còn giữ.

CPU server theo toàn cửa sổ là 16,65% và 17,59% của một lõi logic. Mẫu working set và CPU tích lũy độc lập từ Windows bắt đầu giữa phiên. Trong 1.096 giây bao phủ của A/B, trung vị theo đoạn 10 giây cho server lần lượt 17,1% và 17,9%, cho generator 26,9% và 29,2%. Dải và thời điểm nằm trong [CSV mẫu process](../../benchmarks/results/phase25f/launch/soak-process-samples.csv), còn timeline heap/RSS do Node ghi từ đầu đến cuối trong từng result JSON.

Hai lượt chạy lại B dài 1.800,015 và 1.800,016 giây, mỗi lượt ghi 1.828 join lại, gồm 256 lần sau backlog và 0 disconnect ngoài lịch. Lượt B cuối có full tick p95/p99/max 6,29/6,78/38,43 ms, overrun 0,0065%, gap khỏe tối đa 145,62 ms và reconnect p95 86,354 ms. Queue và toàn bộ bộ đếm cleanup ở cuối về 0, gồm 0 timer và worker exit 0. RSS đỉnh của lượt này là 183,52 MiB. Cả bốn lượt của A/B đạt ngưỡng. Soak C 7.200 giây đang chờ thực hiện. [Raw và trạng thái soak](../../benchmarks/results/phase25f/consolidated/soak/manifest.json)

Bài chẩn đoán churn PvP 64 client chạy 540,007 giây với GC ở hai đầu cửa sổ. Sau GC, `heapTotal` từ 22,63 lên 43,80 MiB, young space từ 8 lên 32 MiB, `heapUsed` từ 11,94 xuống 8,48 MiB và old-space used từ 5,443 xuống 5,440 MiB. RSS sau GC từ 79,15 lên 100,80 MiB. ArrayBuffer sau GC từ 0,09 lên 2,47 MiB, gồm chi phí buffer quan sát của workload. Kết quả này phân biệt dung lượng heap với bộ nhớ JS còn dùng trong bài 540 giây. Xu hướng sau 30 phút hoặc nhiều giờ vẫn cần cửa sổ chẩn đoán dài hơn. [Raw chẩn đoán](../../benchmarks/results/phase25f/heap-diagnostic/)

## Tái lập trên Windows

```powershell
$out = 'benchmarks/results/phase25f'
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run benchmark:acceptance -- --suite matrix --output $out
npm.cmd run benchmark:acceptance -- --suite stress --output $out
npm.cmd run benchmark:acceptance -- --suite impairment --output $out
npm.cmd run benchmark:acceptance -- --suite soak --case a,b --output $out
npm.cmd run benchmark:acceptance -- --suite soak --case c --output $out
```

Gọi lại cùng suite và output để tiếp tục. `--case` nhận danh sách ID trong kế hoạch, `--limit` giới hạn số lượt mới. `--retry` lặp lượt lỗi hoặc trượt ngưỡng và giữ nguyên bản ghi cũ. `--report` dựng lại báo cáo mà không phát tải. Khi đổi nguồn hoặc kế hoạch, dùng output root mới. Một suite dùng lock thư mục `runner.lock`. Chỉ gỡ lock còn sót sau khi xác nhận tiến trình trong `owner.json` đã dừng. `Ctrl+C` yêu cầu đóng worker và ghi lượt interrupted.

Các lượt trace bổ sung dùng lệnh dưới đây với mỗi bộ uplink/downlink/jitter/spike của bảng impairment. Ring giữ tối đa 65.536 stage. Thời gian receive-to-execute ghép bằng UUID/seq/action ID trong clock server, chỉ bao gồm action có đủ hai mốc trong phần ring còn giữ. Trace thêm chi phí quan sát, nên phân loại cửa sổ tải dùng suite chuẩn.

```powershell
npm.cmd run benchmark -- --scenario churn --traffic pvp --clients 8,64 --format compact --server-trace --seed 2025 --warmup 3 --duration 12 --cooldown 1 --uplink 50 --downlink 50 --jitter 15 --spike 0 --output "$out/trace-moderate"
npm.cmd run benchmark -- --scenario churn --traffic pvp --format compact --clients 64 --warmup 10 --duration 540 --cooldown 5 --reconnect-timing early --heap-diagnostics --output "$out/heap-diagnostic"
```

`--heap-diagnostics` gọi GC có chủ đích trước khi reset bộ đo và sau khi chốt cửa sổ, để ghi heap spaces và bộ nhớ trước/sau GC. Phép chẩn đoán sử dụng tập instrumentation riêng.

```powershell
$qa = Join-Path 'benchmarks/results/phase25f' ('qa-' + [datetime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff'))
$legacy = Join-Path $qa 'legacy-source'
New-Item -ItemType Directory -Force $qa | Out-Null
git archive --format=zip --output="$qa/phase25b.zip" f42ee2a src
Expand-Archive -LiteralPath "$qa/phase25b.zip" -DestinationPath $legacy
node scripts/benchmark/browser-acceptance.mjs --server-root $legacy --output "$qa/browser"
node scripts/benchmark/fairness.mjs | Set-Content -Encoding utf8 "$qa/fairness.json"
npm.cmd run benchmark:balance -- --trials 40 --seed 2025 --output "$qa/balance"
npm.cmd run benchmark:parry -- --phase25e --trials 2 --seed 2025 --output "$qa/parry"
node scripts/benchmark/duel-network.mjs --clients 8 --trials 2 --seed 2025 --output "$qa/duel-8"
npm.cmd run benchmark:responsiveness -- --trials 3 --sweep 100 --up 50 --down 50 --jitter 15 --output "$qa/browser-moderate"
```

Browser dùng Chrome headless và CDP. Fixture đặt XY, Z, HP và tạo Player mới để kiểm tra điều kiện khởi đầu có thể lặp lại. Các thao tác qua DOM/Canvas và WebSocket thật. Các phép thử WAN thật và người chơi thật cần phiên riêng.

## B?ng ?o

Th?i gian ghi theo ms tr? c?t gi?y v? t?n s?. CPU t?nh theo ph?n tr?m m?t CPU logic. D?i trong b?ng ma tr?n l? min?max gi?a c?c l??t ???c ch?n. Gap v? jitter l? c?c ph?n v? t?nh tr?n kho?ng nh?n trong c?ng k?t n?i, tr? khi ghi r?.

<!-- BEGIN MEASURED TABLES -->
### Tất cả kịch bản theo mức tải

| Client | Lượt | Full p50 | p95 | p99 | Max | Overrun % | CPU % | Snapshot p95 byte | MiB/s | RTT p95 | Jitter p95 | Gap khỏe p99 | Gap khỏe max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 21 | 0,03–0,07 | 0,33–0,45 | 0,43–0,91 | 1,04–8,16 | 0,0000 | 1,20–2,89 | 262–656 | 0,00–0,01 | 0,71–2,31 | 16,13–32,39 | 63,12–69,17 | 64,51–73,75 |
| 8 | 21 | 0,04–0,09 | 0,96–1,20 | 1,15–2,11 | 1,66–15,60 | 0,0000 | 2,08–5,65 | 1.160–4.173 | 0,17–0,29 | 1,21–3,77 | 16,70–38,53 | 63,22–69,79 | 65,20–76,71 |
| 16 | 21 | 0,04–0,12 | 1,48–2,00 | 1,73–3,17 | 2,55–25,97 | 0,0000–0,0833 | 2,76–8,28 | 2.127–5.620 | 0,64–0,99 | 1,61–4,24 | 16,65–35,02 | 63,40–70,69 | 65,55–88,71 |
| 32 | 21 | 0,04–0,16 | 2,27–3,49 | 2,69–5,13 | 3,57–30,69 | 0,0000–0,0278 | 4,22–11,67 | 3.848–11.550 | 2,32–3,91 | 2,42–4,94 | 16,97–26,46 | 63,50–69,74 | 66,94–129,94 |
| 64 | 21 | 0,04–0,22 | 3,82–7,20 | 4,76–8,28 | 6,62–55,48 | 0,0000–0,0833 | 7,47–20,36 | 7.368–22.033 | 8,95–15,61 | 4,70–11,53 | 17,53–41,21 | 63,60–71,91 | 67,43–134,39 |

### Chi tiết 64 client theo kịch bản

| Kịch bản | Lượt | Full p50 | p95 | p99 | Max | Overrun % | CPU % | Snapshot p95 byte | MiB/s | RTT p95 | Jitter p95 | Gap khỏe p99 | Gap khỏe max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| idle | 3 | 0,04–0,05 | 4,53–6,72 | 5,06–8,28 | 6,98–51,28 | 0,0000–0,0833 | 8,31–11,69 | 7.368 | 8,95–8,96 | 5,63–8,32 | 20,08–25,57 | 63,85–66,72 | 67,43–89,53 |
| movement | 3 | 0,06–0,10 | 4,36–6,06 | 5,07–6,44 | 8,10–8,16 | 0,0000 | 12,84–17,91 | 9.153–9.162 | 11,09–11,10 | 6,19–7,45 | 17,53–22,88 | 63,60–68,48 | 70,07–73,58 |
| pve | 3 | 0,10–0,15 | 6,43–7,20 | 7,46–8,25 | 9,29–16,64 | 0,0000 | 17,50–20,36 | 21.662–22.033 | 15,45–15,54 | 9,44–10,82 | 23,96–24,61 | 66,63–68,99 | 74,78–75,75 |
| pvp | 3 | 0,17–0,22 | 5,07–6,63 | 6,51–7,10 | 10,33–38,33 | 0,0000–0,0278 | 15,05–18,49 | 10.734–10.813 | 11,97–12,02 | 7,19–9,87 | 21,78–24,65 | 67,09–69,77 | 73,30–91,94 |
| burst | 3 | 0,12–0,19 | 3,82–6,45 | 4,76–7,47 | 6,62–13,11 | 0,0000 | 7,47–13,46 | 12.567–13.259 | 11,44–11,52 | 4,70–8,54 | 19,60–31,62 | 64,76–69,74 | 70,79–74,58 |
| churn | 3 | 0,16–0,18 | 4,65–7,14 | 5,53–8,05 | 7,48–55,48 | 0,0000–0,0555 | 11,25–20,07 | 19.549–20.425 | 15,54–15,61 | 7,23–11,53 | 23,88–41,21 | 67,93–71,91 | 78,31–134,39 |
| slow | 3 | 0,09–0,10 | 6,25–6,52 | 6,76–7,10 | 8,82–23,69 | 0,0000–0,0278 | 18,30–19,58 | 9.142–9.152 | 10,99–10,99 | 8,26–9,21 | 20,77–23,30 | 67,25–69,08 | 70,63–76,40 |

### Trung vị p95 full tick giữa ba lượt PvP

```mermaid
xychart-beta
    title "Full tick p95 của PvP compact"
    x-axis "Client" [1, 8, 16, 32, 64]
    y-axis "ms" 0 --> 10
    bar [0.37, 1.06, 1.71, 3.17, 6.26]
```

### Slow receivers 64 client

| Slow slots | Pause / dự kiến | Ngắt backlog | Join lại sau pause | Lỗi transport khi pause | Gap p99 / max khỏe ms | Hz/slot khỏe | Queue max byte | Chuẩn |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 3/3 | 1 | 1 | 0 | 65,15 / 76,85 | 20,01 | 50.422 | PASS |
| 4 | 12/12 | 4 | 4 | 1 | 67,25 / 70,33 | 20,00 | 65.031 | PASS |
| 8 | 24/24 | 8 | 8 | 0 | 65,71 / 81,63 | 20,00 | 52.123 | PASS |
| 16 | 48/48 | 16 | 16 | 1 | 67,36 / 149,48 | 20,00 | 65.462 | PASS |

### Impairment WebSocket có churn

| Profile | Client | RTT p95 ms | Jitter p95 ms | Gap p99 / max ms | Reconnect p95 ms | Ngắt ngoài kế hoạch | Overrun | Chuẩn |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| downlink-heavy | 8 | 150,09 | 31,40 | 69,97 / 85,34 | 155,85 | 0 | 0/1201 | PASS |
| high | 8 | 241,98 | 61,32 | 90,90 / 96,27 | 243,46 | 0 | 0/1200 | PASS |
| local | 8 | 1,62 | 23,60 | 67,66 / 72,21 | 6,95 | 0 | 1/1201 | PASS |
| low | 8 | 71,17 | 24,17 | 66,51 / 80,59 | 80,95 | 0 | 0/1200 | PASS |
| moderate | 8 | 138,30 | 51,95 | 85,88 / 99,48 | 144,91 | 0 | 0/1200 | PASS |
| unstable | 8 | 216,25 | 95,18 | 144,39 / 192,89 | 168,28 | 0 | 0/1200 | PASS |
| uplink-heavy | 8 | 150,15 | 30,02 | 69,28 / 80,21 | 153,46 | 0 | 0/1201 | PASS |
| downlink-heavy | 64 | 157,06 | 36,99 | 77,09 / 94,37 | 159,64 | 0 | 0/1201 | PASS |
| high | 64 | 243,02 | 52,04 | 84,01 / 104,00 | 251,76 | 0 | 0/1201 | PASS |
| local | 64 | 10,48 | 25,37 | 70,23 / 74,59 | 13,35 | 0 | 0/1202 | PASS |
| low | 64 | 86,25 | 34,73 | 74,77 / 91,18 | 96,80 | 0 | 0/1200 | PASS |
| moderate | 64 | 145,24 | 54,70 | 83,37 / 105,29 | 153,66 | 0 | 1/1200 | PASS |
| unstable | 64 | 201,50 | 101,27 | 142,86 / 194,51 | 149,00 | 0 | 0/1201 | PASS |
| uplink-heavy | 64 | 158,12 | 34,67 | 75,13 / 86,72 | 170,95 | 0 | 0/1201 | PASS |

### Soak 64 client

| Lượt | Giây | Tick / snap Hz | p95 / p99 / max ms | Overrun % | CPU % một lõi | RSS min–max MiB | RSS đầu→cuối MiB | Payload MiB/s | Join lại | Backlog | Heartbeat | Gap khỏe max ms | Lỗi / mất ngoài lịch | Cleanup | Chuẩn |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| b lanes/soak-b | 1.800,012 | 60,00 / 20,00 | 4,89 / 6,44 / 83,44 | 0,0204 | 17,59 | 73,46–180,09 | 74,55→180,09 | 11,04 | 1828 | 256 | 0 | 183,96 | 0 / 0 | OK | PASS |
| a  | 1.800,005 | 60,00 / 20,00 | 4,87 / 5,85 / 82,24 | 0,0139 | 16,65 | 73,50–179,95 | 74,57→179,91 | 11,97 | 1796 | 0 | 0 | 157,88 | 0 / 0 | OK | PASS |
| b lanes/soak-b-pong | 1.800,015 | 60,00 / 20,00 | 6,36 / 6,84 / 80,69 | 0,0120 | 17,48 | 75,07–182,92 | 75,07→182,90 | 11,04 | 1828 | 256 | 0 | 184,32 | 0 / 0 | OK | PASS |
| b lanes/soak-final | 1.800,016 | 60,00 / 20,00 | 6,29 / 6,78 / 38,43 | 0,0065 | 17,49 | 76,64–183,52 | 76,88→183,52 | 11,04 | 1828 | 256 | 0 | 145,62 | 0 / 0 | OK | PASS |

### Trace action và browser theo profile

| Profile | 8 client p95 ms / mẫu | 64 client p95 ms / mẫu | Chrome input–Canvas p50 ms | Chrome underrun |
| --- | --- | --- | --- | --- |
| local | 116,13 / 176 | 102,79 / 1171 | 46,60 | 0,00% |
| low | 121,38 / 160 | 111,89 / 1095 | 102,80 | 0,00% |
| moderate | 110,09 / 156 | 121,31 / 1126 | 140,20 | 0,00% |
| high | 97,49 / 158 | 106,20 / 1105 | 240,10 | 0,00% |
| uplink-heavy | 135,30 / 148 | 125,24 / 1140 | 170,30 | 0,00% |
| downlink-heavy | 110,66 / 160 | 131,94 / 1087 | 172,20 | 0,00% |
| unstable | 72,49 / 157 | 114,56 / 1162 | 144,20 | 0,00% |

### Callback bất thường lớn nhất trong raw benchmark

| Suite / lượt | Tick | Callback ms | Fan-out ms | Gap callback ms | Queue max byte |
| --- | --- | --- | --- | --- | --- |
| soak / b | 54876 | 83,75 | 83,10 | 20,99 | 0 |
| soak / a | 54873 | 82,36 | 82,04 | 34,97 | 0 |
| soak / b | 12109 | 82,35 | 80,39 | 28,60 | 0 |
| matrix / slow-64-2 | 3711 | 62,57 | 61,76 | 10,86 | 0 |
| soak / b | 29451 | 60,91 | 60,35 | 38,17 | 0 |
| matrix / churn-64-3 | 1557 | 55,88 | 27,52 | 35,07 | 0 |
| matrix / idle-64-3 | 3948 | 51,28 | 51,16 | 29,94 | 0 |
| stress / slow-16 | 3840 | 50,91 | 50,55 | 21,47 | 0 |
| soak / b | 31377 | 47,94 | 47,73 | 21,72 | 0 |
| soak / a | 32523 | 44,86 | 44,39 | 16,96 | 0 |
<!-- END MEASURED TABLES -->
