# Xác minh Phase 3.3 · WebSocket xác thực

## Baseline và kiểm thử

Workspace sạch ở đầu pha. Bản Phase 3.2 được chạy lại từ bản export Git `33db40d` để đối chiếu typecheck, build và 116/116 test thường. PostgreSQL 18.6 chạy trong cụm loopback thử nghiệm riêng. Baseline PostgreSQL đạt 14/14 mục. Schema PostgreSQL giữ 7 bảng, 51 cột nghiệp vụ và 6 migration.

Phase 3.3 qua typecheck, build, 116/116 test thường và 24/24 mục PostgreSQL. Có 10 mục mới tính cả suite cha. Thử nghiệm TCP im lặng cho thấy driver trả lỗi và pool hoàn tất shutdown sau khoảng 1,14 giây với deadline thử nghiệm.

Suite mới mở WebSocket thật trên cả legacy và compact, gọi HTTP logout thật, và chạy SQL trên schema dùng một lần. Các trường hợp bao gồm Origin thiếu/sai, upgrade bằng subprotocol guest, token sai/giả mạo account và session, frame vượt cap, input trước AUTH/JOIN/ACK, AUTH/JOIN trùng, controller tranh chấp, JWT cũ hoặc JWT khác phiên khi renew, lỗi PostgreSQL, revalidation và logout đến giữa query, socket đóng và shutdown khi đang AUTH. Lượt renewal trong lúc dash giữ cùng Player, HP, dash và watermark input. Sau logout, observer thấy controller cũ, queued input và projectile của Player đã được dọn. Phiên PostgreSQL khác vẫn dùng được. [Thiết kế và hợp đồng](../design/AUTHENTICATED_WEBSOCKET.md)

## Chrome thật qua HTTPS/WSS

Chrome headless 158.0.8127.91 chạy frontend chính qua Vite HTTPS loopback và kết nối backend qua proxy WSS. Chứng chỉ tự ký chỉ dùng cho kiểm thử local. Lượt khởi tạo đầu dùng Chrome single-process bị lỗi tạo context đồ họa. Lượt chạy lại dùng Chrome multiprocess đã xác nhận:

- Register/login qua HTTP trên origin HTTPS, cookie refresh HttpOnly, Secure, SameSite=Strict.
- Đàm phán `ggd-auth-v1-compact-1`, AUTH, JOIN, full snapshot, ACK và di chuyển bằng phím D với server xác nhận sequence.
- JWT test có TTL 30 giây. Renewal do client lập lịch sau khoảng 22,7 giây, giữ nguyên socket và Player UUID.
- HTTP logout gửi thông báo thu hồi, xóa cookie và đóng kết nối. Một phiên khác bị chỉnh hết hạn trong PostgreSQL chuyển client về trạng thái cần đăng nhập lại.
- Offline mở canvas và không kết nối gameplay WS. Trang test trên một HTTPS origin khác, khác port, không mở được WSS auth; integration test WS xác nhận phản hồi 403. Đây là kiểm tra Origin của WebSocket.

## Phương pháp tải

Windows x64, Node.js 24.11.1, PostgreSQL 18.6, AMD Ryzen 7 7435HS với 16 CPU logic. Server và generator là hai tiến trình loopback, PostgreSQL chạy local. So sánh PvP compact, nén tắt, seed 33. Ma trận có warm-up 2 giây và đo 8 giây, riêng mất DB 12 giây. Baseline guest khởi động không có auth và không query PostgreSQL. Kịch bản thường bật revalidation và không có renewal. Tài khoản và session fixture nằm trong schema test dùng một lần. Stagger dùng HTTP refresh thật bằng cookie fixture. Burst đồng thời dùng JWT replacement do cùng signer của test phát hành qua IPC để cô lập đường WS. HTTP login/logout và callback runtime được đo riêng.

Ngưỡng đặt trước gồm 59–61 Hz tick, 19–21 Hz snapshot, full tick p95 dưới 10 ms, p99 dưới 16,67 ms, overrun tối đa 0,1%, gap p99 nhóm khỏe dưới 100 ms, 0 ngắt ngoài kế hoạch và cleanup hoàn tất. Ngưỡng auth là AUTH p95 tối đa 250 ms và từ JOIN đến snapshot đầu p95 tối đa 350 ms. Logout commit vô hiệu hóa quyền trong cùng lượt xử lý trước HTTP 204. Dùng mốc 100 ms cho phép đo end-to-end local từ lúc gửi logout tới lúc generator quan sát thu hồi/cleanup. Lease PostgreSQL tối đa 10 giây kể từ khi bắt đầu lần đọc thành công gần nhất. 

## Ma trận 8 và 64 client

RSS và heap tại cuối cửa sổ. CPU là phần trăm một core. Throughput là application payload snapshot, đơn vị MiB/s. Loop là event-loop delay p99 của server, đơn vị ms.

| Client | Tải | Tick / snapshot Hz | Full tick p50 / p95 / p99 / max ms | CPU % | RSS / heap MiB | Loop p99 | Snapshot MiB/s | Gap khỏe p99 ms |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 8 | Guest | 60,03 / 19,97 | 0,10 / 1,04 / 1,47 / 1,65 | 6,63 | 70,60 / 13,75 | 21,25 | 0,22 | 63,13 |
| 8 | Thường | 60,01 / 19,96 | 0,10 / 1,08 / 1,34 / 2,23 | 6,62 | 74,66 / 15,64 | 19,51 | 0,21 | 63,94 |
| 8 | HTTP refresh + renewal rải | 60,00 / 20,00 | 0,09 / 1,17 / 1,35 / 1,93 | 15,04 | 75,64 / 15,46 | 22,76 | 0,21 | 63,85 |
| 8 | Renewal đồng thời | 59,91 / 19,97 | 0,10 / 1,11 / 1,21 / 2,38 | 4,67 | 76,44 / 15,81 | 18,28 | 0,21 | 66,15 |
| 8 | Reconnect | 60,06 / 19,98 | 0,09 / 1,17 / 1,36 / 1,83 | 6,24 | 76,79 / 15,66 | 23,49 | 0,21 | 62,99 |
| 8 | Login/logout + thu hồi ngoài tiến trình | 59,98 / 19,99 | 0,10 / 1,09 / 1,35 / 2,05 | 8,20 | 77,28 / 16,04 | 23,27 | 0,18 | 67,18 |
| 8 | Bão hòa DB | 59,98 / 19,99 | 0,11 / 1,08 / 1,63 / 2,05 | 5,46 | 76,20 / 15,06 | 19,38 | 0,21 | 52,68 |
| 8 | Mất kết nối DB | 59,97 / 19,99 | 0,09 / 1,02 / 1,27 / 1,99 | 4,81 | 76,43 / 15,84 | 19,40 | 0,14 | 52,56 |
| 8 | Receiver chậm | 59,97 / 19,99 | 0,11 / 1,13 / 1,39 / 1,94 | 4,88 | 76,25 / 15,14 | 19,66 | 0,21 | 52,17 |
| 64 | Guest | 59,99 / 20,00 | 0,27 / 4,43 / 5,02 / 5,35 | 15,82 | 80,63 / 18,51 | 21,99 | 11,93 | 54,63 |
| 64 | Thường | 59,98 / 19,99 | 0,25 / 4,58 / 5,11 / 5,85 | 17,17 | 90,68 / 23,39 | 22,30 | 11,67 | 54,46 |
| 64 | HTTP refresh + renewal rải | 59,97 / 19,99 | 0,25 / 4,65 / 5,31 / 6,15 | 17,18 | 92,73 / 25,35 | 23,56 | 11,79 | 55,39 |
| 64 | Renewal đồng thời | 60,12 / 19,96 | 0,27 / 4,54 / 5,28 / 6,45 | 18,32 | 91,07 / 21,86 | 23,46 | 11,82 | 68,59 |
| 64 | Reconnect | 60,11 / 19,95 | 0,26 / 4,40 / 4,95 / 5,38 | 15,79 | 90,25 / 22,56 | 22,89 | 11,68 | 68,91 |
| 64 | Login/logout + thu hồi ngoài tiến trình | 60,02 / 19,96 | 0,30 / 4,68 / 5,25 / 6,98 | 17,94 | 91,95 / 23,54 | 22,51 | 11,42 | 54,18 |
| 64 | Bão hòa DB | 59,96 / 19,99 | 0,28 / 4,48 / 5,25 / 5,66 | 16,78 | 91,23 / 22,20 | 22,41 | 11,78 | 54,72 |
| 64 | Mất kết nối DB | 60,00 / 19,97 | 0,16 / 4,36 / 5,23 / 7,66 | 11,83 | 92,10 / 23,63 | 22,30 | 7,24 | 55,76 |
| 64 | Receiver chậm | 59,99 / 20,00 | 0,28 / 4,69 / 5,60 / 6,64 | 17,57 | 91,18 / 22,70 | 22,15 | 11,55 | 54,06 |

Cả 18 lượt có 0 tick overrun, 0 client khỏe ngắt ngoài kế hoạch và cleanup đạt. Receiver chậm 64 client có một socket trong nhóm bị pause đóng theo chính sách tải, nhóm khỏe tiếp tục nhận snapshot. Kịch bản mất DB đóng theo kế hoạch toàn bộ socket bị ảnh hưởng. Throughput ở kịch bản này tính trên cả phần cửa sổ sau khi các socket mất quyền.

Phép đo này dùng compact PvP. Lượt Phase 3.2 có spike 56,83 ms dùng legacy PvE với tải HTTP rotation. Spike đó vẫn được lưu trong báo cáo cũ và nguyên nhân còn mở. [Số liệu Phase 3.2](AUTHENTICATION.md)

| Chỉ số auth | 8 client | 64 client |
| --- | ---: | ---: |
| AUTH p50 / p95 / p99, lượt thường | 2,24 / 38,01 / 38,01 ms | 1,79 / 8,46 / 37,04 ms |
| JOIN → welcome p95, lượt thường | 0,70 ms | 1,08 ms |
| JOIN → đồng bộ snapshot đầu p95, lượt thường | 57,04 ms | 47,84 ms |
| Batch DB trong 8 giây, lượt thường | 9 | 15 |
| Batch p95 / khoảng recheck p95, lượt thường | 2,22 ms / 5,04 s | 5,50 ms / 5,10 s |
| Reconnect p95 | 37,59 ms | 58,24 ms |
| HTTP refresh + WS renewal rải p95 | 48,94 ms | 11,25 ms |
| WS renewal đồng thời p95, gồm retry | 1.390,72 ms | 1.855,59 ms |
| WS renewal khi DB bão hòa p95 | 2.289,06 ms | 2.283,35 ms |
| Logout → browser protocol notice đo tại generator | 5,60 ms | 8,92 ms |
| Logout → generator xác nhận controller đã dọn | 8,06 ms | 11,19 ms |
| Thu hồi ngoài tiến trình → đóng socket | 2.706,50 ms | 2.036,37 ms |
| Cắt kết nối DB → socket cuối cùng mất quyền | 7.952,59 ms | 7.964,19 ms |

Burst WS ghi 4 `AUTH_BUSY` ở 8 client và 56 ở 64 client, sau đó toàn bộ renewal thành công qua retry hữu hạn. Bão hòa DB đưa số tác vụ DB đã tiếp nhận lên 12 với pool 4. Có 5 và 4 `DB_BUSY` từ WS ở hai mức tải. Các tác vụ fixture `pg_sleep` cạnh tranh pool, trong đó 4 tác vụ mỗi lượt hết timeout nhận kết nối. Có thời điểm `pg` báo 12 mục chờ trước khi idle clients được cấp trong cùng vòng event loop. Lease hiện tại vẫn có hiệu lực ở cả hai mức tải và 4/4 renewal thử lại thành công. Kịch bản outage cắt riêng TCP relay nối worker với PostgreSQL. Dịch vụ PostgreSQL chính vẫn chạy và lượt probe không tác động các service khác.

## Soak 64 client

Soak loopback compact PvP đo 300,01 giây. Test fixture bắt đầu với JWT 60 giây và dùng JWT 90 giây ở các lượt renewal. Trong 8 đợt có 505 renewal thành công, 8 reconnect có lịch và 2 lần login/logout với tiếp tục qua session mới. Không có lỗi renewal, `AUTH_BUSY`, `DB_BUSY` hoặc ngắt socket ngoài kế hoạch. AUTH p50/p95/p99 là 1,69/7,27/146,63 ms trên 74 kết nối. Đồng bộ đầu p95 49,37 ms, renewal p95 6,42 ms và reconnect p95 56,54 ms.

| Chỉ số | Kết quả |
| --- | ---: |
| Tick / snapshot Hz | 60,00 / 20,00 |
| Full tick p50 / p95 / p99 / max (ms) | 0,18 / 4,33 / 4,86 / 8,20 |
| Overrun trên 18.000 tick | 0 |
| Snapshot gap p99 nhóm khỏe | 65,50 ms |
| Snapshot application payload | 12,01 MiB/s |
| CPU một core | 13,27% |
| RSS cuối / đỉnh lấy mẫu | 94,68 / 107,52 MiB |
| Heap cuối | 23,68 MiB |
| Event-loop delay p99 | 22,36 ms |
| AUTH/renew lookup và revalidation batch trong cửa sổ | 515 và 1.058 |
| Batch p95 và khoảng recheck p95 | 4,07 ms và 5,07 s |
| Logout cleanup nội bộ tối đa / generator xác nhận tối đa | 0,57 ms / 11,43 ms |

Registry tối đa 64 và 2 job xác thực đồng thời trong cửa sổ đo. Mẫu pool mỗi giây ghi tối đa 4 kết nối, 1 operation đã tiếp nhận và 0 đợi. Sau dừng, số socket, controller, Player, auth job, timer và queued action đều về 0. Tiến trình worker đã đợi pool đóng. Bộ đo percentile tick giữ 8.192 mẫu gần nhất. Max và overrun dùng toàn bộ 18.000 tick. Lượt này đánh giá prototype loopback trong 5 phút.

## Đối chiếu 64 client, 60 giây × 3

Lặp xen kẽ guest và authenticated compact PvP, mỗi chế độ ba lượt. Authenticated dùng revalidation và JWT fixture 180 giây để đo trạng thái ổn định không cần renewal. Sáu lượt đạt các cổng timing, gap và cleanup. Tần số tick 59,99–60,01 Hz, snapshot 20,00–20,01 Hz và không có overrun hay ngắt client khỏe.

| Lượt | Full tick p50 / p95 / p99 / max ms | Gap p99 ms | CPU % | RSS / heap MiB | Loop p99 ms | Snapshot MiB/s | Batch DB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Guest 1 | 0,20 / 4,13 / 4,57 / 6,36 | 67,62 | 11,77 | 87,84 / 22,66 | 22,23 | 11,97 | 0 |
| Auth 1 | 0,20 / 4,16 / 4,63 / 5,73 | 65,01 | 13,31 | 93,93 / 25,71 | 22,38 | 11,92 | 173 |
| Guest 2 | 0,20 / 4,14 / 4,80 / 11,26 | 63,73 | 12,58 | 88,04 / 21,61 | 22,48 | 11,97 | 0 |
| Auth 2 | 0,17 / 6,11 / 6,53 / 7,20 | 67,85 | 16,02 | 92,86 / 24,37 | 25,12 | 11,94 | 195 |
| Guest 3 | 0,19 / 5,71 / 6,55 / 7,58 | 67,63 | 13,80 | 86,84 / 18,52 | 23,35 | 11,95 | 0 |
| Auth 3 | 0,20 / 4,26 / 4,71 / 7,95 | 67,14 | 13,23 | 91,85 / 20,94 | 22,28 | 11,97 | 172 |

AUTH p95 của ba lượt xác thực lần lượt 7,68, 8,74 và 9,38 ms. JOIN đến snapshot đầu p95 đạt 47,36, 63,37 và 47,53 ms. Sau mỗi lượt auth, pool ghi 0 connection, 0 operation đã tiếp nhận và 0 đợi. So sánh giữ các cổng Phase 2 trong workload local đã đo, với CPU và RAM khác nhau giữa các lượt.

## Lệnh tái lập và tệp thay đổi

Đặt `TEST_DATABASE_URL` tới PostgreSQL loopback thử nghiệm như `.env.example`. Benchmark tự tạo schema ngẫu nhiên và dọn schema sau phép đo.

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase33/matrix matrix
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase33/soak soak
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase33/compare compare
```

- Tạo `src/server/auth/gameplay.ts`, `src/client/network/AuthClient.ts`, `src/shared/authProtocol.ts`, `tests/database/gameplay-auth.test.ts`, `scripts/benchmark/authenticated-websocket.mjs` và hai tài liệu Phase 3.3.
- Sửa server entry, GameServer, HTTP/service/tokens, DB wrapper và repository, metrics server, client entry và NetworkClient, parser/codec, Vite proxy, env mẫu, npm scripts và benchmark worker/driver. Bổ sung xác nhận timestamp JWT vào test hiện có.
- Cập nhật README, Architecture, Network Protocol, Decisions, Progress, Roadmap, Requirements Traceability và tài liệu triển khai HTTP auth. JSON từng lượt ở thư mục Git-ignored `benchmarks/results/phase33/`.

Khởi động browser local bằng `npm.cmd run dev` sau migrate và cấu hình `AUTH_ENABLED=true`, `VITE_WS_AUTH=true`, JWT secret, Origin và TLS phù hợp. Dùng API register rồi gọi `AuthClient.login(identifier,password)` trong một module kiểm thử cùng origin, tải lại game và quan sát Network → WS. Để đi qua lịch renewal trong dưới một phút, đặt `ACCESS_TOKEN_TTL_SECONDS=30` trên môi trường test. Kiểm tra logout qua API rồi thử kết nối từ trang loopback ở port khác. Chrome thực tế được chạy với backend 58333, origin HTTPS 55333 và probe origin HTTPS 55334.
