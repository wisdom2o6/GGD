# Xác minh Phase 3.4 · Character Management

## PostgreSQL và hồi quy

PostgreSQL 18.6 trên loopback dùng hai cặp database/role riêng `ggd_dev` và `ggd_test`. Pool giới hạn 4 connection và 8 lượt đợi. `.env.local` được bỏ qua và không có trong Git index. Cấu hình được kiểm với auth bật, PvE, Origin `http://localhost:5173` và cookie local HTTP. Dev có đủ migration 001–006, không có pending, và có 51 cột trong bảy bảng nghiệp vụ. Thứ tự số cột theo account, auth session, class, realm, map, character và stats là 7, 6, 4, 5, 7, 14, 8.

Kiểm tra trực tiếp catalog cho kết quả Kiếm Tu, Pháp Tu, Trận Sư; Luyện Khí, Trúc Cơ, Kim Đan; và `COMBAT_ARENA`. Test và benchmark PostgreSQL chạy trong các schema riêng của `ggd_test`. [Schema và profile](../design/CHARACTER_MANAGEMENT.md)

| Kiểm tra | Trước Phase 3.4 | Sau Phase 3.4 |
| --- | ---: | ---: |
| TypeScript typecheck | Đạt | Đạt |
| Vite production build | Đạt | Đạt |
| Test thông thường | 116/116 | 117/117 |
| Test runner PostgreSQL và WebSocket | 24/24 | 32/32 |

Các ca mới dùng PostgreSQL và WebSocket thật để kiểm quota cạnh tranh, trùng tên NFC, rollback stats, metadata không hợp lệ, BIGINT, Origin, rate limit, cross-account, dữ liệu thiếu, pool bận và kết quả JOIN đến sau disconnect/logout/expiry/lease/shutdown. Giao thức kiểm cả legacy lẫn compact, reject mã Phase 3.3 và chặn input trước ACK. Bộ hiện có tiếp tục kiểm guest, offline, combat, renewal, reconnect và cleanup.

## Chrome headless

Chrome 158.0.8127.91 chạy Canvas thật qua HTTP/WS loopback, Vite proxy và backend entry point dùng `ggd_dev`. Đã đăng ký tài khoản thử, đăng nhập, đọc catalog, tạo Kiếm Tu, đọc roster/chi tiết, chọn, AUTH/JOIN, nhận snapshot compact và gửi ACK. Input bàn phím điều khiển di chuyển và Tam Kiếm Trận. Renewal tự động qua HTTP và WebSocket giữ cùng Runtime Player UUID. Sau logout và restart backend, đăng nhập và JOIN lại bằng cùng Character ID cho UUID mới. Offline render Canvas và di chuyển bằng input bàn phím với `/play` đóng. Đây là browser automation trên loopback.

Lượt đầu bị 400 khi fixture đăng ký bỏ thiếu `confirmPassword`. Lượt sau có đủ trường, đạt sáu bước kiểm chứng đã ghi trong JSON. Bản ghi nằm trong `benchmarks/results/phase34/browser/`.

## Phương pháp và ngưỡng tải

Node.js, WebSocket, PostgreSQL thật trên một máy. Server và generator ở hai tiến trình. Workload PvP compact, seed 33, warmup 2 giây và cooldown 0,5 giây. Snapshot throughput là tổng payload server phát qua WebSocket, tính theo Mb/s thập phân. CPU là phần trăm một core của tiến trình server. RSS và pool lấy đỉnh theo mẫu khoảng một giây. p95/p99 tick lấy từ tối đa 8.192 mẫu gần nhất trong cửa sổ đo. Max và số overrun lấy trên toàn cửa sổ.

Giữ cổng 59–61 Hz tick, 19–21 Hz snapshot, full tick p95 < 10 ms, p99 < 16,67 ms, overrun ≤ 0,1%, gap p99 nhóm khỏe < 100 ms, 0 ngắt ngoài lịch, cleanup và p95 AUTH ≤ 250 ms, JOIN đến snapshot đầu ≤ 350 ms. So sánh Phase 3.3 dùng source lưu tại commit `49d6d3009e375b18635296862eadceda5313761d`. Pha 3.3 khởi tạo nhóm bốn client, Phase 3.4 dùng nhóm hai theo ngân sách lookup. AUTH và JOIN đo thời gian trên từng kết nối với mức song song đó. So sánh steady-state bắt đầu khi đủ 64 client.

## Ma trận 8 và 64 client

| Workload | Client | Hz tick/snapshot | Full tick p95/p99/max ms | Overrun | CPU % / RSS MiB | Loop p99 ms | Snapshot Mb/s | AUTH/JOIN p95 ms | Cổng |
| --- | ---: | --- | --- | ---: | --- | ---: | ---: | --- | --- |
| Gameplay | 8 | 59,98 / 19,99 | 1,10 / 1,40 / 1,84 | 0 | 4,09 / 82,27 | 19,48 | 1,81 | 45,35 / 47,24 | Đạt |
| HTTP/renewal | 8 | 60,06 / 19,99 | 1,05 / 1,28 / 1,69 | 0 | 6,63 / 89,20 | 19,38 | 1,79 | 34,27 / 56,05 | Đạt |
| Reconnect | 8 | 59,98 / 19,99 | 1,11 / 1,43 / 1,77 | 0 | 5,47 / 82,82 | 19,58 | 1,74 | 36,84 / 47,65 | Đạt |
| DB bão hòa | 8 | 60,09 / 19,99 | 1,24 / 1,38 / 1,84 | 0 | 6,45 / 82,40 | 17,66 | 1,77 | 143,72 / 59,70 | Đạt |
| Slow receiver | 8 | 60,02 / 19,97 | 1,14 / 1,33 / 1,49 | 0 | 1,37 / 82,15 | 17,66 | 1,73 | 35,09 / 53,45 | Đạt |
| Gameplay | 64 | 60,11 / 19,99 | 5,44 / 5,93 / 6,15 | 0 | 19,33 / 92,44 | 21,58 | 99,25 | 1,67 / 60,02 | Đạt |
| HTTP/renewal, lượt đầu | 64 | 0,20 / 0,07 | 5,81 / 6,29 / 7,63 | 0 | — / 97,23 | 24,10 | — | 1,85 / 60,10 | Trượt tick/snapshot |
| Reconnect | 64 | 59,97 / 19,99 | 6,02 / 7,27 / 8,59 | 0 | 22,64 / 95,21 | 24,82 | 98,52 | 3,19 / 50,05 | Đạt |
| DB bão hòa | 64 | 59,97 / 19,99 | 7,16 / 8,05 / 10,04 | 0 | 25,17 / 93,74 | 27,84 | 98,58 | 2,73 / 62,63 | Đạt |
| Slow receiver, lượt đầu | 64 | 60,19 / 19,98 | 7,04 / 8,79 / 34,93 | 1 | 23,61 / 93,75 | 25,95 | 96,62 | 2,43 / 50,09 | Trượt overrun |

Lượt HTTP/renewal 64 đầu tiên ghi 329 tick và 7 mẫu timeline, nhưng elapsed 1.614,69 giây với cấu hình 12 giây. Giữ báo cáo raw và cổng trượt. CPU và throughput tính từ elapsed này không dùng để so công suất. Lượt slow 64 đầu có 1/482 tick quá hạn, tương đương 0,207%. Cả 10 lượt có 0 ngắt nhóm khỏe và cleanup đạt. Tệp trong `benchmarks/results/phase34/matrix/`.

| Độ trễ HTTP/WS p95 (ms) | 8 client | 64 client, ma trận đầu |
| --- | ---: | ---: |
| GET roster | 2,46 | 5,08 |
| GET detail | 4,16 | 8,74 |
| POST tạo đơn, 1 mẫu | 31,86 | 13,60 |
| POST trùng tên cạnh tranh, 14 mẫu | 14,65 | 21,30 |
| Lookup DB trong JOIN khi reconnect | 1,60 | 2,01 |
| Reconnect đầy đủ | 49,32 | 61,03 |

Mỗi workload HTTP/renewal tạo tám nhân vật thành công, bảy conflict trùng tên và renew toàn bộ roster. Hai lượt bão hòa ghi bốn HTTP `DB_BUSY`, năm lần WS `AUTH_UNAVAILABLE` và một `AUTH_BUSY` mỗi lượt. Bốn renewal hoàn tất sau retry. Timeline bão hòa ghi tối đa 4 connection, 8 đợi và 12 lượt đã tiếp nhận. Các workload thường ghi 2 connection và 0 đợi trong ma trận. Khoảng kiểm phiên p95 của các lượt không lỗi thời gian nằm quanh 5,0–5,2 giây, lượt bão hòa 64 ghi 5,61 giây. Cleanup đóng pool và đưa số Player, socket, controller, timer, input và projectile về 0.

## Đối chiếu gameplay xác thực 64 client, 60 giây × 3

| Lượt | Full tick p95/p99/max ms | CPU % / RSS MiB | Loop p99 ms | Snapshot Mb/s | AUTH/JOIN p95 ms | Gap khỏe p99 ms |
| --- | --- | --- | ---: | ---: | --- | ---: |
| Phase 3.3 · 1 | 6,25 / 6,96 / 8,47 | 17,36 / 95,57 | 24,33 | 100,40 | 6,85 / 47,09 | 64,42 |
| Phase 3.4 · 1 | 4,14 / 4,62 / 5,96 | 13,12 / 94,63 | 22,10 | 100,22 | 2,26 / 51,66 | 65,55 |
| Phase 3.3 · 2 | 4,27 / 4,95 / 7,05 | 12,84 / 93,19 | 22,32 | 100,35 | 8,05 / 47,95 | 64,77 |
| Phase 3.4 · 2 | 4,24 / 4,93 / 5,95 | 13,28 / 94,43 | 22,33 | 100,21 | 1,77 / 53,52 | 67,73 |
| Phase 3.3 · 3 | 4,20 / 4,75 / 6,53 | 13,02 / 95,77 | 22,38 | 100,20 | 7,86 / 48,44 | 66,94 |
| Phase 3.4 · 3 | 4,16 / 4,64 / 6,74 | 13,33 / 94,00 | 22,15 | 100,42 | 2,14 / 48,77 | 67,36 |

Cả sáu lượt đạt cổng, tick 59,99–60,01 Hz, snapshot 19,99–20,00 Hz, không có overrun hay ngắt nhóm khỏe. P95 khoảng kiểm phiên 5,05–5,07 giây. Timeline Phase 3.4 ghi đỉnh 2 connection, 0 đợi, 1 lượt đã tiếp nhận. Sau shutdown, pool có 0 connection, 0 đợi và 0 lượt đã tiếp nhận. Tệp trong `benchmarks/results/phase34/compare/`.

## Đo lại hai lượt 64 client trượt ma trận

| Workload 60 giây | Hz tick/snapshot | Full tick p95/p99/max ms | CPU % / RSS MiB | Loop p99 ms | Snapshot Mb/s | AUTH/JOIN p95 ms |
| --- | --- | --- | --- | ---: | ---: | --- |
| HTTP/renewal | 59,99 / 20,00 | 4,20 / 4,63 / 7,53 | 14,17 / 107,03 | 22,30 | 100,22 | 1,88 / 49,74 |
| Slow receiver | 60,01 / 20,00 | 4,14 / 4,74 / 5,85 | 12,58 / 94,88 | 22,18 | 96,95 | 1,79 / 49,08 |

Cả hai lượt đạt cổng, 0 overrun, 0 ngắt nhóm khỏe, cleanup hoàn tất. HTTP/renewal có 64 lần renewal thành công, p95 roster/detail 2,40/5,53 ms, POST đơn 22,12 ms và POST cạnh tranh p95 21,77 ms. Lượt slow ghi một receiver bị đóng, các client khỏe tiếp tục nhận snapshot với gap p99 67,75 ms. Bản ghi raw của lần đầu và lần lặp được giữ lần lượt ở `matrix/` và `repeat/`.

## Soak kết hợp 64 client, 300 giây

Đạt toàn bộ cổng. 505 renewal thành công, tám reconnect có cùng Character ID và hai lần logout rồi đăng nhập và vào lại. Trong các lượt renewal, 512 GET roster và 512 GET detail đều thành công, p95 lần lượt 3,65 và 5,38 ms. Có tám POST thành công và bảy xung đột trùng tên như kỳ vọng. POST đơn đạt 23,24 ms với một mẫu, POST cạnh tranh p95 19,90 ms. Lượt soak ghi 0 `AUTH_BUSY`, 0 `DB_BUSY` và 0 ngắt nhóm khỏe.

| Chỉ số | Kết quả |
| --- | ---: |
| Tick / snapshot | 60,00 / 20,00 Hz |
| Full tick p95 / p99 / max | 4,28 / 4,87 / 17,39 ms |
| Overrun | 1 / 18.001 tick (0,0056%) |
| Event-loop delay p99 / max | 22,36 / 36,77 ms |
| CPU / RSS mẫu cao nhất | 13,09% một core / 140,09 MiB |
| Snapshot payload / gap khỏe p99 | 100,68 Mb/s / 65,68 ms |
| AUTH / JOIN đến snapshot p95 | 2,06 / 49,04 ms |
| Lookup JOIN / reconnect p95 | 5,22 / 56,65 ms |
| Renewal p95 / batch session interval p95 | 6,24 ms / 5,07 giây |
| Pool / đợi / tiếp nhận cao nhất theo mẫu | 2 / 0 / 1 |
| Từ gửi logout đến xác nhận cleanup, tối đa | 9,02 ms |

Sau shutdown, cả controller index account/character, auth job, Player, socket, queue, timer và pool đều về 0. Tệp gốc ở `benchmarks/results/phase34/soak/soak-64-1.json`.

## Lệnh tái lập

```powershell
npm.cmd run db:health
npm.cmd run db:migrate:status
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/character-browser.mjs

$out = 'benchmarks/results/phase34/reproduce'
New-Item -ItemType Directory -Force $out | Out-Null
git archive --format=zip --output=$out/baseline.zip 49d6d3009e375b18635296862eadceda5313761d src
Expand-Archive -LiteralPath "$out/baseline.zip" -DestinationPath "$out/baseline"
npm.cmd run benchmark:ws-auth -- "$out/matrix" characters
npm.cmd run benchmark:ws-auth -- "$out/compare" character-compare "$out/baseline"
npm.cmd run benchmark:ws-auth -- "$out/soak" character-soak
npm.cmd run benchmark:ws-auth -- "$out/repeat" character-repeat
```

Dùng thư mục output mới cho mỗi lượt để giữ dữ liệu gốc. Browser runner dùng profile Chrome tạm và chỉ ghi tài khoản thử vào `ggd_dev`. Benchmark runner yêu cầu `TEST_DATABASE_URL` và dọn các schema ngẫu nhiên đã tạo.

## Tệp Phase 3.4

| Nhóm | Tạo mới | Chỉnh sửa |
| --- | --- | --- |
| Server | `src/server/characters/service.ts` | `src/server/index.ts`, `src/server/GameServer.ts`, `src/server/auth/{gameplay,http}.ts`, `src/server/db/repositories.ts`, `src/server/metrics/ServerMetrics.ts` |
| Shared và client | `src/shared/characters.ts`, `src/client/network/CharacterClient.ts` | `src/shared/{authProtocol,config,Player}.ts`, `src/client/main.ts`, `src/client/network/{AuthClient,NetworkClient}.ts`, `vite.config.ts` |
| Test và benchmark | `tests/database/characters.test.ts`, `scripts/benchmark/character-browser.mjs` | `tests/auth.test.ts`, `tests/database/gameplay-auth.test.ts`, `scripts/benchmark/{authenticated-websocket,LoadClient,run,worker}.mjs` |
| Tài liệu | `docs/design/{CHARACTER_API,CHARACTER_MANAGEMENT}.md`, báo cáo này | `README.md`, `docs/{ARCHITECTURE,DECISIONS,NETWORK_PROTOCOL,PROGRESS,ROADMAP}.md`, `docs/design/REQUIREMENTS_TRACEABILITY.md` |

## Nghiệm thu

Đạt kiểm thử chức năng và các cổng kỹ thuật local trong các lượt đối chiếu, đo lại và soak nêu trên. Profile tên, quota, hệ phái và chỉ số cần duyệt trước khi mở cho sản phẩm. Bằng chứng trên trình duyệt của pha này dùng HTTP/WS loopback. Playtest người thật và WAN còn mở.

Phase 3.5 cần quyết định trạng thái nào được ghi qua `characters.version`, luật giữ entity trong combat khi mất mạng, quyền takeover và đồng bộ cùng entity. BR58 tiếp tục mở cho đến khi có kiểm thử tái kết nối trong cửa sổ có thể nhận hit hoặc gục. [Ma trận truy vết](../design/REQUIREMENTS_TRACEABILITY.md)
