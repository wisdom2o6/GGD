# Xác minh Phase 3.5A · Character Load & Save Foundation

## Cổng đặt trước phép đo

Workload PvP compact loopback giữ ngưỡng Phase 3.4. Tick 59–61 Hz, snapshot 19–21 Hz, full tick p95 < 10 ms và p99 < 16,67 ms, overrun ≤ 0,1%, gap p99 của client khỏe < 100 ms, AUTH p95 ≤ 250 ms, JOIN đến snapshot đầu p95 ≤ 350 ms, 0 ngắt ngoài lịch ở nhóm khỏe và cleanup hoàn tất.

Với autosave 30 giây và PostgreSQL khỏe, đặt thêm save p95 ≤ 250 ms, thời gian đợi lịch p95 ≤ 750 ms và tuổi dirty cao nhất ≤ 35 giây. Toàn bộ lượt autosave phải giới hạn hai job đang chạy, 64 mục đợi và hai finalization entry, với 0 CAS conflict hoặc commit không rõ kết quả trong workload chuẩn. Stress dùng chu kỳ 500 ms đồng bộ và chèn lỗi, tập trung vào giới hạn tài nguyên, retry, lưu lại thành công và cleanup.

## Baseline, PostgreSQL và trình duyệt

Baseline thuộc working tree Phase 3.4 và được chạy lại trước chỉnh sửa. `db:health` trả PostgreSQL 18.6, migration 001–006 đã áp dụng và không còn pending. Dev/test dùng hai cặp database và role `ggd_dev`, `ggd_test`. Pool giữ 4 connection và 8 lượt đợi. Sáu migration và từ điển học thuật được đối chiếu theo working tree. Typecheck và build đạt, test thường 117/117, PostgreSQL và WebSocket 32/32.

Hồi quy cuối chạy đạt typecheck và Vite build, 124/124 test thường và 39/39 mục PostgreSQL/WebSocket. Lượt kiểm cuối bao gồm regression giữ mục autosave khi foreground đang dùng pool và JOIN chờ một giao dịch PostgreSQL đang giữ khóa hàng.

Hồi quy vị trí dùng HTTP, WebSocket và PostgreSQL thật trong schema riêng. Các ca gồm tạo qua HTTP, X/Y trong snapshot đầu, ACK, autosave, CAS đối thủ, pool bão hòa, statement timeout, mất phản hồi sau COMMIT thật, logout/expiry/lease trong lookup, fallback và reconnect qua restart. Test scheduler dùng clock điều khiển để kiểm giới hạn, coalescing, thay đổi khi ghi, retry cạn ngân sách và drain tác vụ đã dispatch.

Chrome headless 158.0.8127.91 chạy phiên thực qua Vite HTTP/WS loopback với `ggd_dev` và mặc định kỳ ghi 30 giây. Script tạo một tài khoản/nhân vật thử, di chuyển bằng input Canvas và dùng Tam Kiếm Trận. Đã xác minh trực tiếp version tăng và X/Y đổi trong PostgreSQL, reconnect cùng Character ID tạo UUID mới và nạp lại X/Y đã ghi, restart vẫn đọc được cùng X/Y/version. Renewal giữ UUID, và chế độ luyện tập offline nhận input với socket gameplay đóng. Tệp evidence nằm dưới `benchmarks/results/phase35a/browser/`.

## Phương pháp

Các lượt đối chiếu dùng cùng mã 3.5A, cùng JOIN nạp vị trí, cùng snapshot compact, seed 33 và workload PvP. Lượt control để trống scheduler trong benchmark worker. Lượt autosave dùng lịch thực 30 giây. Mỗi cửa sổ đo 60 giây sau hai giây warmup, với một cặp 8 client và ba cặp 64 client. Server, generator và PostgreSQL chạy trên cùng máy qua loopback. CPU tính theo một core server, RSS và heap unit MiB, snapshot tính payload ứng dụng Mb/s.

Lượt 300 giây chạy autosave có lệch lịch, đọc roster/detail đồng thời với renewal và reconnect theo nhóm nhỏ. Stress dùng interval 500 ms đồng bộ, lỗi tạm chèn trước transaction ghi và thêm lượt giữ bận PostgreSQL có giới hạn. Tệp raw giữ nguyên mỗi lượt đầu và lượt lặp. Soak và stress áp dụng cùng cổng mạng, với cổng tuổi dirty và save latency dành cho workload bình thường.

## Đối chiếu 8 và 64 client, 60 giây mỗi lượt

| Workload | Tick / snapshot Hz | Full tick p50 / p95 / p99 / max ms | CPU % / RSS đỉnh / heap cuối MiB | Loop p99 ms | Snapshot Mb/s | AUTH / JOIN / gap khỏe p99 ms |
| --- | --- | --- | --- | ---: | ---: | --- |
| 8 control | 60,01 / 20,00 | 0,09 / 1,03 / 1,30 / 2,67 | 4,82 / 81,18 / 18,10 | 19,37 | 1,83 | 36,01 / 62,93 / 66,43 |
| 8 autosave | 59,99 / 20,00 | 0,10 / 1,03 / 1,24 / 2,04 | 4,17 / 82,04 / 16,98 | 19,42 | 1,82 | 37,72 / 52,12 / 66,38 |
| 64 control 1 | 60,01 / 20,00 | 0,19 / 4,24 / 4,80 / 7,56 | 12,99 / 95,94 / 26,42 | 22,27 | 100,37 | 2,70 / 48,82 / 66,06 |
| 64 autosave 1 | 60,01 / 20,00 | 0,22 / 4,39 / 5,36 / 10,46 | 14,16 / 109,67 / 28,05 | 22,95 | 100,39 | 1,66 / 49,46 / 67,24 |
| 64 control 2 | 60,01 / 20,00 | 0,20 / 4,28 / 5,21 / 8,87 | 13,78 / 103,92 / 28,34 | 22,59 | 100,02 | 2,01 / 48,69 / 68,14 |
| 64 autosave 2 | 60,01 / 20,00 | 0,20 / 4,18 / 4,73 / 6,89 | 13,36 / 109,21 / 26,17 | 22,28 | 100,51 | 1,88 / 49,33 / 67,08 |
| 64 control 3 | 60,01 / 20,00 | 0,20 / 4,19 / 4,66 / 6,28 | 12,61 / 93,03 / 18,42 | 22,38 | 99,93 | 1,84 / 49,35 / 68,13 |
| 64 autosave 3 | 60,01 / 20,00 | 0,22 / 4,15 / 4,64 / 9,70 | 13,49 / 110,02 / 25,94 | 22,32 | 100,35 | 1,93 / 49,62 / 68,10 |

AUTH và JOIN trong bảng lấy p95, gap nhóm khỏe lấy p99. Cả tám lượt đạt cổng, 0 overrun, 0 ngắt ngoài lịch trong nhóm khỏe và cleanup hoàn tất. Lượt 8 client autosave hoàn tất 16 ghi với p95 6,60 ms. Mỗi lượt 64 client autosave hoàn tất 128 ghi, khoảng 2,13 ghi/s, p95 5,71–8,43 ms. Queue depth tối đa 1 theo mẫu scheduler, p95 đợi 0 ms và tuổi dirty cao nhất 30,08 giây. PostgreSQL mẫu đỉnh 2 connection, 0 đợi và tối đa 1 operation đã tiếp nhận. Batch revalidation p95 1,66–4,53 ms, khoảng kiểm phiên p95 5,05–5,09 giây.

## Stress 64 client với autosave 500 ms, lượt đầu

Trong 20,01 giây, scheduler ghi thành công 267/388 lượt bắt đầu với 121 lỗi tạm và 121 retry được lập lịch. Có 55 `DB_BUSY`, 393 lần coalescing, 0 CAS conflict và 0 commit không rõ kết quả. Hàng đợi đạt trần 64, thời gian đợi p95 3,18 giây, tuổi dirty cao nhất 11,34 giây. Pool đạt 4 connection, 8 đợi và 12 operation đã tiếp nhận. Tám renewal hoàn tất với p95 11,40 ms, bốn reconnect p95 59,53 ms. Gap p99 nhóm khỏe 54,76 ms và 0 ngắt ngoài lịch.

Tick/snapshot đạt 59,98/19,99 Hz, full tick p50/p95/p99/max 0,27/4,40/4,97/6,81 ms. CPU 15,93%, RSS mẫu đỉnh 94,93 MiB, heap cuối 26,88 MiB, event-loop p99 22,33 ms và snapshot 99,66 Mb/s. Tất cả cổng stress đạt, cleanup hoàn tất.

## Soak kết hợp 64 client, lượt đầu

Lượt đầu đo 300,01 giây. Một lượt ghi chạm giới hạn background và trả `DB_BUSY`, sau đó retry hoàn tất. Cổng 0 lỗi save của workload chuẩn trượt. Không có CAS conflict, commit không rõ kết quả hoặc mất kết nối ngoài lịch trong nhóm khỏe. Bản ghi `soak/persist-soak-64-1.json` được giữ. Scheduler sau đó kiểm tra capacity trước dispatch và giữ hàng FIFO nguyên vị trí khi foreground đang dùng hết ngân sách dành cho background. Ngưỡng nghiệm thu giữ như trước.

Lượt này hoàn tất 638 ghi, 512 renewal, 512 đọc roster, 512 đọc chi tiết và 16 reconnect. Tick/snapshot 60,00/20,00 Hz, full tick p50/p95/p99/max 0,21/4,21/4,74/8,30 ms, 0 overrun. CPU 13,61%, RSS đỉnh 140,98 MiB, heap cuối 17,74 MiB, event-loop p99 22,48 ms, snapshot 100,80 Mb/s. Save p95 7,72 ms và tuổi dirty mẫu cao nhất 30,98 giây. Pool đỉnh ghi 3 connection, 0 đợi và 2 operation đã tiếp nhận. Cleanup hoàn tất.

## Soak lặp lại sau khi thêm kiểm tra capacity

Cả 16 cổng đạt trong 300,00 giây. Scheduler hoàn tất 638 ghi, khoảng 2,13 ghi/s. Một lượt hoãn dispatch vì foreground đang dùng pool và ghi nhận 64 lần coalescing. Không có lỗi save, retry, `DB_BUSY`, CAS conflict, commit không rõ kết quả hoặc ngắt nhóm khỏe ngoài lịch. Cả 512 renewal, 512 đọc roster, 512 đọc chi tiết và 16 reconnect hoàn tất.

| Chỉ số | Đo lại |
| --- | ---: |
| Tick / snapshot | 60,00 / 20,00 Hz |
| Full tick p50 / p95 / p99 / max | 0,20 / 4,32 / 4,87 / 6,39 ms |
| Overrun | 0 / 18.001 tick |
| CPU / RSS đỉnh / heap cuối | 14,02% một core / 117,15 MiB / 22,01 MiB |
| Event-loop p99 / payload snapshot | 22,45 ms / 100,78 Mb/s |
| AUTH / JOIN / renewal p95 | 2,27 / 49,71 / 6,20 ms |
| Revalidation p95 / khoảng kiểm phiên p95 | 4,25 ms / 5,07 giây |
| Reconnect p95 / gap khỏe p99 | 73,06 / 64,41 ms |
| GET roster / detail p95 | 4,41 / 4,82 ms |
| Save p95 / p99 | 8,51 / 31,31 ms |
| Đợi lịch p95 / max / đỉnh queue | 0 / 99,82 ms / 2 |
| Tuổi bản dirty max / thời gian từ lần ghi gần nhất max | 30,07 / 59,57 giây |
| Pool kết nối / đợi / tiếp nhận theo mẫu | 3 / 0 / 1 |

Cleanup đưa Player, socket, controller, queue, active job, finalization entry, timer và pool về 0. Dữ liệu gốc ở `soak-repeat/persist-soak-64-1.json`.

## Stress lặp lại sau khi thêm kiểm tra capacity

Lượt 500 ms đạt toàn bộ cổng. Scheduler hoàn tất 267/335 lượt ghi, 68 lỗi đến từ fault injection và 68 retry được lập lịch. Có 29 lượt hoãn dispatch vì pool, 0 `DB_BUSY` và 0 lỗi CAS hoặc commit không rõ kết quả. Queue vẫn đạt 64 mục, p95 đợi lịch 4,70 giây và tuổi dirty max 12,36 giây trong kịch bản dồn tải. Pool mẫu đỉnh 4 connection, 8 đợi và 12 operation đã tiếp nhận. Auth hoàn tất 8 renewal p95 13,51 ms và 4 reconnect p95 74,28 ms.

Tick/snapshot 60,05/19,98 Hz, full tick p50/p95/p99/max 0,26/4,40/5,05/6,80 ms, 0 overrun. CPU 17,72%, RSS đỉnh 96,77 MiB, event-loop p99 23,48 ms. Snapshot 99,65 Mb/s, gap nhóm khỏe p99 68,14 ms, 0 ngắt ngoài lịch và cleanup hoàn tất. Dữ liệu gốc ở `stress-repeat/persist-stress-64-1.json`.

## Lệnh tái lập và tệp

```powershell
npm.cmd run db:health
npm.cmd run db:migrate:status
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/character-browser.mjs --persistence
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35a/reproduce-compare persistence-compare
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35a/reproduce-stress persistence-stress
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35a/reproduce-soak persistence-soak
```

Dùng output mới cho mỗi lần đo lại. Cả hai kịch bản trên chạy được trực tiếp trên bản có kiểm tra capacity.

| Nhóm | Tạo mới | Chỉnh sửa trong Phase 3.5A |
| --- | --- | --- |
| Server | `src/server/characters/persistence.ts` | `src/server/{GameServer,GameWorld,index}.ts`, `src/server/characters/service.ts`, `src/server/auth/gameplay.ts`, `src/server/db/{database,repositories}.ts`, `src/server/metrics/ServerMetrics.ts` |
| Test và harness | `tests/persistence.test.ts` | `tests/database/gameplay-auth.test.ts`, `scripts/benchmark/{authenticated-websocket,character-browser,run,worker}.mjs` |
| Tài liệu | Báo cáo này và `docs/design/CHARACTER_PERSISTENCE.md` | `README.md`, `docs/{ARCHITECTURE,DECISIONS,NETWORK_PROTOCOL,PROGRESS,ROADMAP}.md`, `docs/design/REQUIREMENTS_TRACEABILITY.md` |

## Nghiệm thu và phần kế tiếp

Đạt kỹ thuật local trong phạm vi nạp và autosave X/Y. Lần ghi thành công gần nhất là điểm khôi phục. Gameplay vẫn despawn ngay khi release. Phase 3.5B cần xác định khi nào giữ entity để tiếp tục nhận hit, thời gian grace, quyền takeover và xác thực lại trước khi cấp quyền điều khiển trên cùng entity. Phase 3.5C xử lý lượt ghi cuối, chính sách shutdown và recovery. BR58 và kiểm thử WAN còn mở. [Ma trận FR/BR](../design/REQUIREMENTS_TRACEABILITY.md)
