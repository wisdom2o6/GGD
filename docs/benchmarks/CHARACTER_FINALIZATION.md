# Xác minh Phase 3.5C · Final save, shutdown và recovery

Các số đo và cổng chưa đạt trong tài liệu này giữ theo từng lượt Phase 3.5C. Phase 3.5D tái lập cả hai lỗi bằng workload gốc, lưu trace và báo riêng kết quả sau sửa. [Báo cáo Phase 3.5D](PERSISTENCE_ACCEPTANCE.md)

## Cổng đặt trước phép đo

Các workload compact PvP qua loopback giữ nguyên cổng gameplay của Phase 3.5B. Tick 59–61 Hz, snapshot 19–21 Hz, full tick p95 < 10 ms, p99 < 16,67 ms và overrun ≤ 0,1%. Gap snapshot p99 < 100 ms cho client khỏe, AUTH p95 ≤ 250 ms, JOIN đến snapshot đầu p95 ≤ 350 ms và không có ngắt ngoài lịch.

Với PostgreSQL khả dụng, final save có p95 thực thi ≤ 250 ms. Finalization từ biên despawn đến kết quả có p95 ≤ 4 giây và max < 10 giây, kể cả khi 64 projection đồng thời vào hàng đợi. Shutdown phải báo đủ 100% projection cần lưu ở nhóm confirmed hoặc equivalent trước deadline drain 10 giây. Với outage, kết quả phải báo đúng số chưa xác nhận, giới hạn hai job và 64 owner, và kết thúc drain trong 10 giây cộng tối đa 250 ms sai số đo loopback. Fresh JOIN chờ barrier phải trả mã retryable, rồi nạp đúng X/Y đã commit và dùng UUID mới. Recovery chỉ được thực hiện đọc khóa hàng và không được ghi đè trạng thái khác.

## Workspace và kiểm thử

Baseline của HEAD có workspace sạch, PostgreSQL 18.6, migration 001–006 đã áp dụng và không còn pending. Typecheck, build, 130/130 test thường và 46/46 mục PostgreSQL/WebSocket đạt. Báo cáo 3.5B, gồm smoke có lỗi rồi đồng bộ lại harness, được giữ ở tài liệu của pha đó. Test và benchmark mới dùng các schema tạm trong `ggd_test`.

Hồi quy cuối đạt typecheck, Vite build, **134/134 test thường và 52/52 mục PostgreSQL/WebSocket**, không có test skip. Schema giữ bảy bảng, 51 cột nghiệp vụ và sáu migration. Truy vấn sau lượt cuối xác nhận không còn schema fixture Phase 3 trong `ggd_test`. Một schema còn lại từ lượt subprocess timeout trước khi sửa harness được đối chiếu là fixture test và đã dọn.

Test PostgreSQL qua WebSocket kiểm freeze tại retention expiry, một final save đi sau autosave đang khóa row, fresh JOIN chờ owner cũ, và quyền lưu server sau logout, revoke, account disabled và lease expiry. Một TCP relay local bỏ đúng frame `CommandComplete COMMIT` từ PostgreSQL trước khi driver nhận. Lượt đó ghi version một lần, recovery đọc `FOR SHARE` và nhận một **equivalent**, với zero confirmed và zero unresolved. Kiểm thử khóa row vượt deadline kiểm việc huỷ SQL và fresh JOIN nạp lại checkpoint.

Subprocess chạy đúng entrypoint. Kiểm IPC disconnect với active và retained dirty, restart có UUID mới và auth/ownership/ACK mới, SIGKILL trước autosave và SIGKILL sau autosave đã xác nhận. Lượt sau phục hồi X/Y version 2 và bỏ chuyển động sau checkpoint. Khi khóa row kéo dài qua deadline, subprocess đạt khoảng đo đã đặt 9,5–10,25 giây, thoát 1, báo một unresolved, đóng pool và giữ version 2 trong DB. Trên Windows, một console riêng nhận hai CTRL_C_EVENT, launcher thoát 0, backend ghi đúng một báo cáo shutdown và cổng đóng. Thời gian đo 529 ms cho guest launcher, gồm dừng cả Vite. Chrome/subprocess xác thực có dirty X/Y được kiểm riêng qua IPC.

Chrome headless **158.0.8127.108** đi qua đăng ký/login, tạo và chọn character, AUTH/JOIN/ACK, di chuyển và Tam Kiếm Trận, renewal, autosave 30 giây, chuyển động mới, disconnect, final save sau retention, fresh JOIN, chuyển động mới và shutdown/restart. DB reader xác nhận X/Y/version. Offline luyện tập render Canvas và di chuyển mà không mở `/play`. Profile fixture dùng 1,2/2/0,5 giây cho grace/hard cap/quiet. Đây là chạy Chrome thật qua loopback với CDP và schema cô lập.

Lượt Chrome lưu fixture từ version 0 đến autosave version 1. Finalization sau disconnect ghi version 2 ở X/Y khoảng 405,067/250,504. Shutdown ghi version 3 ở 445,901/250,504, và JOIN sau restart nạp lại cùng tọa độ, cùng version.

## Compact PvP thông thường và soak

Máy Windows chạy server, WebSocket generator và PostgreSQL trên loopback. Compact PvP dùng seed 33, warmup 2 giây và autosave 30 giây. Cột tick tính theo ms. Các lượt 60 giây tắt với client còn active. Soak tắt sau khi ngắt client và bắt đầu retention.

| Lượt | Client | Giây | Tick Hz | Snapshot Hz | Tick p50 / p95 / p99 / max | Overrun | Gap p99 (ms) | AUTH / JOIN p95 (ms) |
| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- |
| Bình thường | 8 | 60 | 59,99 | 20,00 | 0,09 / 1,17 / 1,40 / 2,11 | 0 | 66,01 | 37,18 / 58,38 |
| Bình thường | 64 | 60 | 60,01 | 20,00 | 0,20 / 6,38 / 6,85 / 11,27 | 0 | 69,32 | 3,16 / 52,33 |
| Soak renewal/resume | 64 | 300 | 60,00 | 20,00 | 0,18 / 6,46 / 7,00 / 76,27 | 5/18.001 | 66,50 | 5,48 / 63,46 |

Các lượt trên đạt mọi cổng, zero unexpected healthy close, zero DB_BUSY/AUTH_BUSY và cleanup thành công. Soak có 34 lượt resume cùng UUID, p95 75,01 ms, 50 tiếp xúc sát thương trên entity retained, 504 renewal và 640 autosave.

| Lượt | CPU một core | RSS / heap peak (MiB) | Loop delay p99 (ms) | DB connection / waiting peak | Autosave p95 (ms) | Final queue / exec / lifecycle p95 (ms) | Shutdown (ms) | Confirmed / dirty |
| --- | ---: | ---: | ---: | --- | ---: | --- | ---: | --- |
| 8 bình thường | 5,29% | 81,85 / 18,45 | 23,04 | 2 / 0 | 6,53 | 16,24 / 40,54 / 43,81 | 45,58 | 8/8 |
| 64 bình thường | 19,50% | 110,53 / 33,39 | 25,40 | 2 / 0 | 8,14 | 71,05 / 7,02 / 71,79 | 75,53 | 64/64 |
| Soak 64 | 19,72% | 118,16 / 41,62 | 25,74 | 3 / 0 | 9,09 | 29,21 / 1,42 / 29,96 | 32,64 | 64/64 |

Peak queue shutdown lần lượt 8, 64 và 64. Hai lượt 64 có finalization max 73,34 ms và 30,75 ms, dưới deadline.

## Outage và lượt churn

Outage benchmark dùng PostgreSQL thật qua relay local. Sau tám giây gameplay với autosave thử nghiệm 1,2 giây, relay đóng trước khi bắt đầu shutdown. Dịch vụ PostgreSQL và kết nối fixture ngoài relay tiếp tục chạy.

| Client | Drain (ms) | Confirmed | Equivalent | Unresolved / dirty | Retry | Retry exhaustion | Peak queue | Cleanup |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 8 | 7.070,26 | 0 | 0 | 2/2 | 6 | 2 | 4 | Đạt |
| 64 | 7.119,34 | 0 | 0 | 53/53 | 159 | 53 | 56 | Đạt |

Outage đạt cổng drain và báo đủ unresolved. Lượt 64 trượt cổng autosave queue p95 kế thừa 750 ms ngay ở đoạn trước khi cắt link, với 3.158,89 ms khi đẩy autosave ở kỳ thử 1,2 giây. Báo cáo gốc giữ nguyên cổng và kết quả. Hai lượt churn ban đầu không hoàn tất do token fixture ban đầu có thời hạn dài hơn token renewal. Tệp lỗi được giữ ở `run1`.

Lượt `churn2` hoàn tất workload, nhưng 4/8 client ở hai quy mô hết hạn vì nhóm reconnect không được renew. Finalization p95 lần lượt 6.021,50 và 5.320,57 ms, trượt cổng 4 giây. Lượt `churn3` renew cả nhóm vừa reconnect, chuyển đợt giữ pool vào lúc các entity đang detached, và cho scheduler lấp job cuối ngay khi job trước trả slot. Cả hai lượt 60 giây dùng fault trước COMMIT kéo dài 3,5 giây, sau đó thực hiện fresh JOIN.

| Client | Tick p95 / p99 (ms) | Finalization p95 / max (ms) | Final exec p95 (ms) | Fresh JOIN lại / p95 (ms) | Final commit trong workload | Shutdown confirmed / dirty |
| ---: | --- | --- | ---: | --- | ---: | --- |
| 8 | 0,94 / 1,32 | 4.302,78 / 4.302,78 | 8,46 | 12 / 49,92 | 12 | 8/8 |
| 64 | 5,25 / 6,81 | 3.314,92 / 4.366,76 | 1,72 | 72 / 100,24 | 71 | 64/64 |

Cả hai quy mô có zero unexpected healthy close, zero overrun, cleanup đầy đủ, pool peak 4 connection và 8 lượt đợi trong timeline. Đợt contention thăm dò thêm trả bốn lượt bị từ chối tại admission DB mỗi quy mô. Lượt 64 đạt toàn bộ cổng. Lượt 8 vẫn trượt finalization p95 trong kịch bản fault. Không đổi ngưỡng hoặc backoff để vượt cổng đó.

## Chạy lại và dữ liệu

```powershell
npm.cmd run db:health
npm.cmd run db:migrate:status
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/character-browser.mjs --finalization
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35c/reproduce-normal finalization
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35c/reproduce-churn finalization-churn
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35c/reproduce-soak finalization-soak
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35c/reproduce-outage finalization-outage
```

JSON local nằm trong `benchmarks/results/phase35c/{run1,churn2,churn3,soak1,outage1,browser}`. Mỗi bản benchmark giữ mẫu thống kê, timeline tài nguyên, cohort WebSocket, tình trạng cleanup và cổng trượt. Phase 3.5D tiếp tục stress/acceptance trên tổ hợp vòng đời dài hơn. Kiểm thử người chơi thật và WAN vẫn ngoài bằng chứng local. [Thiết kế và giới hạn dữ liệu](../design/CHARACTER_FINALIZATION.md)

| Nhóm | Tệp triển khai và kiểm chứng |
| --- | --- |
| Runtime | `src/server/GameServer.ts`, `auth/gameplay.ts`, `characters/persistence.ts`, `metrics/ServerMetrics.ts` |
| DB và tiến trình | `src/server/db/database.ts`, `db/repositories.ts`, `src/server/index.ts`, `scripts/dev.mjs` |
| Kiểm thử | `tests/persistence.test.ts`, `tests/database/gameplay-auth.test.ts`, các harness `authenticated-websocket.mjs`, `character-browser.mjs`, `run.mjs` và `worker.mjs` trong `scripts/benchmark/` |
| Tài liệu | README, kiến trúc, giao thức, quyết định, tiến độ, lộ trình, thiết kế persistence/resume/finalization và ma trận FR/BR |
