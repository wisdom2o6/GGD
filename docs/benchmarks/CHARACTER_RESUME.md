# Xác minh Phase 3.5B · Disconnect Grace & Entity Resume

## Cổng đặt trước phép đo

Local compact PvP giữ ngưỡng 59–61 Hz tick, 19–21 Hz snapshot, full tick p95 < 10 ms và p99 < 16,67 ms, overrun ≤ 0,1%, gap khỏe p99 < 100 ms, AUTH p95 ≤ 250 ms, JOIN đến snapshot đầu p95 ≤ 350 ms, 0 ngắt ngoài lịch nhóm khỏe và cleanup hoàn tất. Giữ giới hạn 64 entity, 64 admission slot và 72 transport. Cổng mới là p95 từ bắt đầu reconnect đến ACK được gửi ≤ 350 ms, p95 từ reserve đến ACK server nhận ≤ 350 ms, 100% lượt dự kiến resume giữ UUID và sai số xử lý deadline max ≤ 100 ms trên loopback. Lượt chuẩn có autosave giữ các cổng 3.5A.

## Baseline và kiểm thử

Đã chạy lại baseline Phase 3.5A trong working tree. PostgreSQL 18.6 có đủ migration 001–006 và 0 pending. Typecheck, build, 124/124 test thường và 39/39 mục PostgreSQL/WebSocket đều đạt trước triển khai. Hồi quy cuối đạt typecheck, build, 130/130 test thường và 46/46 mục PostgreSQL/WebSocket. Sáu migration, bảy bảng và 51 cột giữ nguyên. PostgreSQL test dùng các schema tạm riêng trong `ggd_test`.

Test loopback thật bao phủ sát thương melee, phi kiếm, Dummy, defeat và respawn, logout sau commit, từ chối sai account/session, phiên mới cùng account, ACK mới và sequence từ 0, lookup bị hủy, JWT/lease expiry trong rebind, 64 retained trước khi ngoài account JOIN, và autosave đang giữ khóa hàng khi resume. Test kiểm chứng dirty X/Y do Dash đã bắt đầu vẫn lưu khi thiếu controller. CAS conflict và mất phản hồi COMMIT giữ quarantine trên cùng UUID qua resume. Clock điều khiển kiểm biên quiet period, giới hạn cứng, tái nối nhanh và cleanup. Unit gameplay kiểm tiếp diễn startup, phi kiếm đã phóng, dash, parry, cooldown và gravity qua ngắt controller. Các suite cũ vẫn kiểm codec, guest và offline.

Chrome headless 158.0.8127.91 qua HTTP/WS thật, Vite proxy và `ggd_dev` đã tạo một account/character thử. Đã AUTH/JOIN/ACK, di chuyển, dùng Tam Kiếm Trận, renewal, đọc version từ PostgreSQL, nối lại cùng UUID/vị trí/HP và kiểm `admission=resumed`. Restart tạo UUID mới với X/Y đã commit và `admission=fresh`. Luyện tập offline render và nhận input. Tệp browser ở `benchmarks/results/phase35b/browser/2026-12-05T05-47-33-583Z.json`.

## Đối chiếu gameplay thường

Hai nhánh dùng cùng mã được đo, PostgreSQL thật, PvP compact và autosave 30 giây. Control tắt retention trong benchmark worker. Lượt normal bật profile 15/30/5 giây. Seed 33, warmup 2 giây, mỗi lượt đo 60 giây. Server và generator là hai tiến trình cùng máy. CPU tính một core, RSS là đỉnh mẫu và heap là số cuối cửa sổ. Snapshot Mb/s là payload ứng dụng.

| Lượt | Full tick p50/p95/p99/max ms | CPU % / RSS / heap MiB | Loop p99 ms | Snapshot Mb/s | AUTH/JOIN p95 ms | Gap p99 ms |
| --- | --- | --- | ---: | ---: | --- | ---: |
| 8 control | 0,07/1,08/1,18/2,22 | 3,64/81,73/17,20 | 17,29 | 1,80 | 40,30/51,51 | 63,61 |
| 8 normal | 0,07/1,07/1,19/1,75 | 3,57/81,80/18,15 | 17,38 | 1,80 | 37,72/58,45 | 63,64 |
| 64 control 1 | 0,18/6,41/7,02/9,79 | 17,11/106,93/25,77 | 23,04 | 100,09 | 2,17/60,58 | 67,76 |
| 64 normal 1 | 0,16/6,35/6,95/10,49 | 20,05/109,43/28,95 | 23,12 | 100,23 | 1,85/59,80 | 67,49 |
| 64 control 2 | 0,17/6,36/7,13/16,28 | 17,92/109,31/28,42 | 23,20 | 100,27 | 2,08/59,53 | 68,45 |
| 64 normal 2 | 0,17/6,33/6,90/8,97 | 21,06/110,40/29,01 | 22,64 | 100,41 | 5,47/59,92 | 67,84 |
| 64 control 3 | 0,17/6,27/6,81/9,69 | 16,90/104,34/22,41 | 22,89 | 100,09 | 1,79/60,73 | 67,45 |
| 64 normal 3 | 0,17/6,33/6,85/8,83 | 16,59/109,50/32,43 | 22,74 | 100,43 | 2,04/59,62 | 67,46 |

Cả tám lượt đạt cổng. Tick 60,00–60,02 Hz, snapshot 19,99–20,00 Hz, 0 overrun và 0 ngắt ngoài lịch. Autosave hoàn tất 16 lượt ghi ở 8 client và 127–128 ở mỗi lượt 64 client. Dữ liệu gốc ở `benchmarks/results/phase35b/compare/`.

## Ma trận disconnect, 24 giây mỗi lượt

Capacity dùng cấu hình kiểm thử 5/9/1 giây để đo hết hạn trong cửa sổ ngắn. Sau khi tất cả socket đóng, phép đo đợi registry giải phóng toàn bộ admission slot rồi kiểm số entity còn lại. Vòng đầu nối lại cùng UUID. Vòng thứ hai chờ expiry và JOIN fresh. Mixed và slow dùng mặc định 15/30/5 giây.

| Lượt | Full tick p50/p95/p99/max ms | CPU % / RSS MiB | Loop p99 ms | Snapshot Mb/s | Resume p95 / reserve→ACK p95 ms |
| --- | --- | --- | ---: | ---: | --- |
| 8 capacity | 0,08/1,15/1,30/1,60 | 1,69/81,62 | 17,33 | 1,03 | 61,73 / 54,91 |
| 8 mixed | 0,08/1,18/1,62/24,06 | 4,82/88,61 | 18,35 | 1,71 | 92,59 / 44,47 |
| 8 slow | 0,09/1,09/1,22/1,75 | 8,66/82,55 | 17,29 | 1,77 | — |
| 64 capacity | 0,11/6,13/7,11/8,44 | 8,72/94,92 | 22,73 | 50,59 | 65,15 / 60,91 |
| 64 mixed | 0,18/6,62/7,32/8,20 | 10,35/97,80 | 22,97 | 99,49 | 112,40 / 64,43 |
| 64 slow | 0,17/6,39/7,10/8,31 | 19,40/93,63 | 22,74 | 99,27 | — / 38,94 |

- Cả sáu lượt đạt cổng. Lượt 8 mixed có một overrun dưới 0,1%. Tất cả có 0 ngắt ngoài lịch trong nhóm khỏe và cleanup đạt. Snapshot phát khoảng 20 Hz. Payload capacity thấp hơn vì có đoạn giữ entity khi cả roster đã đóng transport.
- Capacity đạt 8/8 và 64/64 resume giữ UUID, rồi 8 và 64 fresh sau expiry. Đỉnh retained là 8 và 64 với 0 controller trong đoạn cả roster ngắt. Server ghi 7 và 58 tiếp xúc gây sát thương lên retained. Sai số xử lý expiry cao nhất 3,92 ms và 11,59 ms. Test WebSocket riêng đã thử JOIN của nhân vật ngoài roster và nhân vật khác cùng account khi đủ 64 entity.
- Mixed đạt 14/14 resume cho mỗi mức tải, gồm churn nhóm nhỏ, HTTP logout và revoke từ PostgreSQL. Lượt 64 thực hiện 60 renewal và có 5 lần auth-layer gặp `DB_BUSY` dưới tải DB chủ động. Pool đạt đỉnh 4 connection, 8 đợi và 12 operation đã tiếp nhận. Resume hoàn tất trong ngân sách retry.
- Receiver chậm 8 client tiếp tục sau pause trên socket hiện có. Receiver chậm 64 client bị đóng một lần và resume cùng entity. Đã ghi một ACK resume và hai hit lên retained trong workload đó.

Dữ liệu gốc ở `benchmarks/results/phase35b/matrix/`. Smoke đầu quan sát registry ngay sau client-close và đọc được 7/8 mục đã release. Harness được sửa để đợi kết quả quan sát từ server trong thời hạn một giây. Lượt lỗi vẫn ở `smoke/resume-capacity-8-1.failure.json`.

## Soak kết hợp 64 client, 300 giây

Đạt toàn bộ cổng. Có 34/34 resume giữ UUID, gồm rejoin sau logout và revoke ngoài tiến trình. Có 58 tiếp xúc gây sát thương lên entity đang giữ. Autosave hoàn tất 638 ghi và giữ cùng persistence owner qua các lần resume. Hoàn tất 504 renewal, 512 GET roster và 512 GET detail. Nhóm khỏe có 0 ngắt ngoài lịch. Không có `AUTH_BUSY`, `DB_BUSY`, lỗi save, retry, conflict hay commit không rõ kết quả.

| Chỉ số | Kết quả |
| --- | ---: |
| Tick / snapshot | 60,00 / 20,00 Hz |
| Full tick p50 / p95 / p99 / max | 0,15 / 6,36 / 6,79 / 22,27 ms |
| Overrun | 2 / 18.001 tick (0,011%) |
| CPU / RSS đỉnh / heap cuối | 19,39% một core / 117,80 MiB / 21,39 MiB |
| Event-loop delay p99 / snapshot payload | 22,89 ms / 100,37 Mb/s |
| Gap p99 nhóm khỏe | 67,39 ms |
| AUTH / JOIN / renewal p95 | 5,57 / 59,96 / 9,83 ms |
| Resume p95 / từ reserve tới ACK p95 | 52,39 / 44,53 ms |
| Revalidation p95 / khoảng kiểm phiên p95 | 6,23 ms / 5,10 giây |
| Phát hiện revoke DB ngoài tiến trình, một mẫu | 4,71 giây |
| Save p95 / queue đỉnh / tuổi dirty max | 10,79 ms / 1 / 30,25 giây |
| Pool kết nối / đợi / tiếp nhận đỉnh theo mẫu | 3 / 0 / 1 |
| Player / slot kết nối / transport đỉnh theo mẫu | 64 / 64 / 64 |

Cleanup đưa world entity, controller, retained, rebind, finalization, DB job, socket và timer về 0. Dữ liệu gốc ở `benchmarks/results/phase35b/soak/resume-soak-64-1.json`.

## Lệnh tái lập

```powershell
npm.cmd run db:health
npm.cmd run db:migrate:status
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/character-browser.mjs --resume
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35b/reproduce-compare resume-compare
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35b/reproduce-matrix resume-matrix
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35b/reproduce-soak resume-soak
```

Dùng output mới khi chạy lặp để giữ dữ liệu cũ. Tệp mới gồm tài liệu này, `docs/design/CHARACTER_RESUME.md` và `tests/resume.test.ts`. Tệp chỉnh sửa trong pha này gồm `src/server/{GameServer,GameWorld,index}.ts`, `src/server/auth/{gameplay,http}.ts`, `src/server/characters/service.ts`, `src/server/db/repositories.ts`, `src/server/metrics/ServerMetrics.ts`, `src/shared/{Player,protocol}.ts`, `src/client/main.ts`, `src/client/network/NetworkClient.ts`, `tests/database/gameplay-auth.test.ts`, `scripts/benchmark/{LoadClient,authenticated-websocket,character-browser,run,worker}.mjs` và các tài liệu vòng đời được liên kết.

## Nghiệm thu và phần kế tiếp

Đạt kỹ thuật local cho disconnect grace, combat tiếp diễn và resume cùng entity. Profile 15/30/5 giây còn chờ duyệt. BR58 có bằng chứng trong grace, với giới hạn khi expiry, fresh load hoặc process restart. Kiểm thử người thật và WAN còn mở. Phase 3.5C cần thiết kế final projection, fence theo version, deadline shutdown và recovery khi không xác nhận được lần ghi cuối. [Ma trận FR/BR](../design/REQUIREMENTS_TRACEABILITY.md)
