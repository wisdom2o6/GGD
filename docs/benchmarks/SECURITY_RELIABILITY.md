# Phase 3.7C · Benchmark bảo mật và độ tin cậy

Dùng LoadClient compact PvP, worker hiện có và hai topology trên cùng máy Windows. Cả hai dùng PostgreSQL disposable với role restricted, TLS verify-full, 30 giây autosave, application DB pool 4/chờ 8 và các cổng Phase 3.5. Lượt direct giữ Origin HTTP loopback. Lượt proxy dùng một hop HTTPS/WSS. Client benchmark parse snapshot trong Node.

| Workload | Cấu hình định trước |
| --- | --- |
| Ordinary | 8, 32, 64 client. 60 giây/lượt, 3 lần mỗi cấu hình. Thêm refresh hợp lệ, đọc roster/detail và resume cùng entity. |
| Soak | 64 client, 1.800 giây. 29 vòng đọc roster/detail, refresh và renewal theo nhóm, disconnect/resume và mỗi vòng thứ tư chờ hết retention rồi fresh JOIN. Đợt cuối renew trước shutdown. |
| Fault riêng | DB pool trong khi refresh, hàng đợi Argon2id, finalization retry, cắt kết nối DB và slow receiver. Lượt fault có ngân sách, báo từ chối kỳ vọng và giữ ngưỡng Phase 3.5 cho tải tương ứng. |
| Đánh giá | Tick 59–61 Hz, snapshot 19–21 Hz, tick p95 < 10 ms/p99 < 16,67 ms, overrun ≤ 0,1%, gap p99 < 100 ms, AUTH p95 ≤ 250 ms, JOIN p95 ≤ 350 ms, bandwidth compact so mốc Phase 3.5, đủ checkpoint và cleanup. Queue, tuổi dirty và finalization dùng ngưỡng có sẵn trong runner. |

```powershell
$env:GGD_OPENSSL = 'D:/Wisdom/Git/usr/bin/openssl.exe'
$env:VITE_WS_AUTH = 'true'
$env:VITE_WS_URL = ''
npm.cmd run build
node scripts/benchmark/restricted-runtime.mjs benchmarks/results/phase37c/matrix-1 matrix
node scripts/benchmark/restricted-runtime.mjs benchmarks/results/phase37c/soak-1 soak
```

Dùng thư mục output mới cho mỗi lần chạy. `GGD_POSTGRES_BIN` có thể trỏ tới thư mục `bin` PostgreSQL 18. Kết quả cũ 8 và 64 client có trong báo cáo [Phase 3.7B](../security/SECURITY_HARDENING.md).

## Soak 1.800 giây qua proxy

**PASS · 29/29 cổng.** Bắt đầu 05:10:27 ngày 06/12/2026, UTC+07. Thời gian đo 1.800,018 giây. Worker đo event bằng collector bộ nhớ hữu hạn; smoke và các lượt sau dùng đường worker stderr.

| Nhóm | Kết quả |
| --- | --- |
| Nhịp mô phỏng / snapshot | 60,000 / 20,000 Hz. Full tick p50/p95/p99/max 0,187 / 5,406 / 6,185 / 18,081 ms. Percentile dùng 8.192 mẫu lưu trong tổng 108.001 tick. |
| Overrun và kết nối | 1/108.001 (0,00093%). Healthy gap p99 69,30 ms, 0 ngắt kết nối ngoài dự kiến. 10 retry admission, toàn bộ hành trình resume/fresh theo kế hoạch hoàn tất. |
| Throughput | 11,92 MiB/s payload snapshot từ server. Generator nhận 11,93 MiB/s sau khi nâng cấp trên socket. |
| AUTH, JOIN, refresh | AUTH p95 54,03 ms, JOIN đến snapshot đầu p95 75,97 ms. 1.920 refresh HTTP 200, backend refresh p95 18,05 ms. Refresh cộng WS renewal p95 39,97 ms. Không có lỗi HTTP hay renewal. |
| Roster, detail và reconnect | Mỗi API có 1.856 phản hồi 200. p95 list/detail đo phía client 31,22/32,71 ms. 88 resume cùng entity và 28 fresh admission. Resume p95 160,92 ms. |
| Autosave và finalization | 3.816 mẫu autosave, duration p95 23,04 ms, queue wait p95 0 ms, max 202,56 ms. Tuổi dirty max 30.147,78 ms. Finalization p95 trước shutdown 166,97 ms, trong drain 39,66 ms. |
| Tài nguyên đo theo mẫu | 64 transport, slot, entity, controller và owner. Retained tối đa 4. DB tối đa 4 connection, 2 admitted, 0 waiting. RSS peak 233,47 MiB, heap dùng peak 71,65 MiB. CPU trung bình 47,03% của một core. Event-loop delay p95/p99/max 21,50/24,71/36,34 ms. |
| Logging và quota | 10 event, 1.700 byte, 0 omitted trong collector. Một nhóm nguồn loopback trong soak. Fairness theo nguồn được đo riêng. |
| Shutdown và DB độc lập | 44,72 ms. 62/62 dirty save xác nhận, 2 vị trí đã khớp, 0 unresolved. Đọc lại 64/64 version/X/Y khớp từ kết nối độc lập. DB connections/admitted/waiting về 0, worker exit 0. |

[Kết quả JSON và timeline](../../benchmarks/results/phase37c/soak-1/proxy/resume-extended-64-1.json) · [Kết quả fixture](../../benchmarks/results/phase37c/soak-1/results.json)

## Ma trận ordinary 8, 32 và 64 client

**PASS · 18/18 lượt ngày 06/12/2026.** Mỗi cấu hình chạy ba lần liên tiếp, 60,00–60,02 giây/lượt. Các ô thời gian là khoảng giữa ba lượt, tính theo ms.

| Topology | Client | Cổng mỗi lượt | Tick p95 / p99 | Gap p99 | AUTH p95 | JOIN p95 | Resume p95 | Shutdown |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| Direct | 8 | 28/28 | 1,06–1,13 / 1,21–1,32 | 63,65–64,40 | 41,46–43,90 | 43,86–59,19 | 46,08–48,07 | 43,71–45,14 |
| Direct | 32 | 28/28 | 3,21–3,25 / 3,60–3,69 | 64,67–66,11 | 6,20–7,88 | 61,12–63,86 | 33,56–65,28 | 55,37–65,60 |
| Direct | 64 | 29/29 | 6,56–6,63 / 7,07–7,17 | 67,36–68,41 | 1,83–1,99 | 57,90–59,79 | 35,44–51,10 | 70,89–78,53 |
| Proxy | 8 | 28/28 | 0,89–0,93 / 1,11–1,12 | 63,56–64,40 | 42,89–154,85 | 46,49–67,76 | 48,89–63,11 | 45,24–50,75 |
| Proxy | 32 | 28/28 | 2,57–2,66 / 3,10–3,13 | 65,82–66,56 | 7,09–7,33 | 53,91–55,07 | 46,54–70,04 | 64,20–69,52 |
| Proxy | 64 | 29/29 | 5,48–5,56 / 6,32–6,41 | 68,46–69,68 | 3,02–5,51 | 53,46–53,97 | 53,16–76,97 | 105,02–109,79 |

Không có tick overrun, healthy disconnect ngoài dự kiến hoặc unresolved save. Kết nối PostgreSQL độc lập đọc khớp cả 624/624 checkpoint cộng dồn qua các lượt. Payload snapshot ở 64 client đạt 11,91–11,96 MiB/s direct và 11,91–11,93 MiB/s qua proxy. Hai nhóm cùng dùng TLS DB, role restricted và event sink, nên số đo so sánh đường HTTPS/WSS tại edge. Chênh lệch tick giữa hai nhóm trên một máy, theo hai block chạy nối tiếp, chưa đủ để quy tác động riêng cho proxy. [Kết quả từng lượt](../../benchmarks/results/phase37c/matrix-1/) · [Cleanup fixture](../../benchmarks/results/phase37c/matrix-1/results.json)

## Fault trên HTTPS/WSS và DB restricted

| Lượt | Kết quả |
| --- | --- |
| Finalization churn 8 | **PASS 21/21**. 60,00 giây, finalization p95 3.351,45 ms, shutdown 49,47 ms, 8/8 dirty save và checkpoint khớp. |
| Finalization churn 64 | **PASS 22/22**. 60,02 giây, finalization p95 3.386,44 ms, shutdown 124,92 ms, 64/64 dirty save và checkpoint khớp. Collector ghi 19 event, 4.165 byte, báo bỏ 11 event. |
| DB outage 64 | **PASS 24/24**. 8,02 giây với autosave 1,2 giây theo fixture. Queue p95 trước khi cắt 24,18 ms. Shutdown 7.157,99 ms, báo 33/33 dirty save unresolved như dự kiến. Kết nối độc lập đọc khớp 64 checkpoint đã xác nhận trước đó. Có 2 event COMMIT chưa rõ lúc drain. |
| Slow receiver 64 | **PASS 25/25**. Một client chậm bị đóng rồi vào lại. Không có healthy disconnect ngoài dự kiến và 64 checkpoint khớp. |
| Saturation 8, lần 1 | **FAIL** assertion của harness. Login dồn đồng thời ngoài tải DB có sẵn, trả cả `AUTH_HASH_BUSY` và `DB_BUSY` trong khi cổng của ca này trông đợi riêng `AUTH_HASH_BUSY`. Giữ nguyên bằng chứng và cấu hình lần 1. |
| Saturation 8, lần 2 | **FAIL** với cùng workload và assertion. Phản hồi ngoài dự kiến của assertion vẫn là `DB_BUSY` trong đợt login đồng thời. |
| Saturation 8, đợt login giãn 3 ms | **PASS 12/12** cho workload chẩn đoán riêng. 12/16 login thành công, 4 `AUTH_HASH_BUSY`, peak Argon2id 2 đang chạy và 8 đợi, về 0/0 khi xong. Trong đợt DB contention có một refresh `DB_BUSY` và bốn `AUTH_UNAVAILABLE` lúc WS renewal. Có 8 renewal hoàn tất qua các đợt và 0 healthy disconnect ngoài dự kiến. |

Hai lượt churn có mốc `admitted=12` và bốn tác vụ SQL batch bị từ chối trong mỗi lượt. `waitingCount` tại thời điểm bắt đầu batch có thể gồm cả công việc đang chờ driver cấp connection idle ở callback kế tiếp. Cổng ứng dụng so bốn connection, 12 admitted và cleanup sau shutdown. Hai lượt burst cho thấy DB và Argon2id là tài nguyên chia sẻ. Workload giãn login đo riêng trần Argon2id và giữ các mức cấu hình hiện có. [Fault ban đầu](../../benchmarks/results/phase37c/fault-1/) · [Chạy lại nguyên burst](../../benchmarks/results/phase37c/fault-2/) · [Lượt chẩn đoán](../../benchmarks/results/phase37c/fault-3/)
