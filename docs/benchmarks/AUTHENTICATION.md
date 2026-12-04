# Xác minh Authentication Phase 3.2

## Môi trường và hồi quy

Windows x64, Node.js 24.11.1, TypeScript 7.0.2, PostgreSQL 18.6, PostgreSQL driver `pg@8.23.1`, AMD Ryzen 7 7435HS với 16 CPU logic và khoảng 15,7 GiB RAM. Dùng cụm PostgreSQL thử nghiệm riêng trên loopback. Các bài test DB tạo schema riêng và dọn sau khi hoàn tất.

| Mốc | Lệnh | Kết quả |
| --- | --- | --- |
| Baseline | `npm run typecheck`, `npm run build` | Đạt |
| Baseline | `npm test` | 110/110 khi chạy lại. Lượt đầu có một lỗi đếm ngắt kết nối trong `benchmark.test.mjs` |
| Baseline | `npm run test:db` | 8/8 trên PostgreSQL 18.6 sau khi thiết lập DB thử nghiệm |
| Phase 3.2 | `npm run typecheck`, `npm run build`, `npm audit` | Đạt, audit registry báo 0 advisory |
| Phase 3.2 | `npm test` | 116/116, gồm 110 kiểm thử hiện có và 6 kiểm thử auth độc lập |
| Phase 3.2 | `npm run test:db` | 14/14, gồm 8 foundation và 6 mục auth PostgreSQL tính cả suite cha |

Kiểm thử bảo mật bao phủ validation, hash và salt, username/email trùng đồng thời, cùng lỗi credential cho account sai hoặc inactive, JWT claim, thuật toán và chữ ký, cookie, Origin, expiration, revocation, ownership, rate limit, tải hash, tải HTTP và DB, timeout, abort, rollback và shutdown. Trong test cạnh tranh, hai refresh dùng chung token trả một `200` và một `401`. Lượt refresh đợi khóa qua giờ hết hạn bị từ chối và digest cũ được giữ. Logout và refresh đồng thời kết thúc với phiên đã thu hồi. Lỗi DB trả `503` và test restart xác nhận phiên khác vẫn dùng được.

Điểm vào `src/server/index.ts` đã được chạy với `DATABASE_URL` trống. Guest khởi động thành công. Auth-enabled thoát lỗi cấu hình trước khi lắng nghe. Kiểm tra output Vite không thấy tên cấu hình JWT, Origin hoặc refresh cookie trong client bundle.

Chrome headless 158.0.8127.91 xác nhận cookie qua Vite proxy và API thật trên hai origin loopback HTTP và HTTPS. Dùng profile tạm và chế độ single-process vì phiên Chrome multiprocess trong môi trường này bị kẹt khi tạo trang. Lượt HTTPS dùng chứng chỉ tự ký thử nghiệm. Các assert kiểm tra HttpOnly, SameSite=Strict, path, thuộc tính Secure tương ứng, cookie không xuất hiện trong `document.cookie` hay header JS, cookie bị xoay/xóa và access token đã thu hồi trả 401. Hành vi Origin sai được xác nhận qua test HTTP với PostgreSQL. Probe cross-origin bổ sung trong Chrome không hoàn tất.

## Argon2id trên máy đo

Hai tác vụ async cùng lúc, 25 mẫu hash gồm hash đầu và 24 mẫu verify mỗi cấu hình. Đơn vị ms.

| Bộ nhớ KiB | Vòng | Parallelism | Hash p50 / p95 / max | Verify p50 / p95 / max |
| ---: | ---: | ---: | ---: | ---: |
| 19456 | 2 | 1 | 27,13 / 31,67 / 31,88 | 26,74 / 28,30 / 28,32 |
| 65536 | 3 | 1 | 139,11 / 148,69 / 152,74 | 192,22 / 201,20 / 202,95 |

Giữ cấu hình mặc định 19.456 KiB, 2 vòng và parallelism 1. Cấu hình 64 MiB/3 vòng được đánh giá riêng, với chi phí thời gian verify cao hơn trên máy này. [Thông số và ngân sách hashing](../design/AUTHENTICATION_IMPLEMENTATION.md)

## Gameplay đồng thời với Authentication HTTP

Tái dùng WebSocket load generator, driver PvE và telemetry Phase 2. Tiến trình server và generator chạy riêng trên cùng máy. Ma trận dùng snapshot legacy, nén tắt, seed 32, warm-up 2 giây, đo 8 giây và cooldown 1 giây. PostgreSQL chạy cùng máy. Mỗi cấu hình chính có một lượt. Hai lượt bổ sung xác minh refresh với 64 client. CPU là tỷ lệ của một core. RSS và heap tại cuối cửa sổ, timeline nằm trong JSON. Throughput là MiB/s application snapshot WebSocket. Client xử lý snapshot và không render.

| Client | Tải HTTP | Tick / snapshot Hz | Tick p95 / p99 / max (ms) | Overrun | CPU % | RSS / heap MiB | Loop delay p99 ms | Snapshot MiB/s | Mất client khỏe |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 8 | Không | 60,07 / 19,98 | 1,11 / 1,32 / 1,87 | 0 | 7,99 | 74,90 / 14,23 | 17,45 | 0,42 | 0 |
| 8 | Đăng ký + login | 60,03 / 19,97 | 1,15 / 1,32 / 1,72 | 0 | 8,17 | 76,47 / 14,98 | 20,58 | 0,40 | 0 |
| 8 | Login sai | 60,06 / 19,98 | 1,12 / 1,36 / 1,69 | 0 | 15,03 | 75,93 / 14,91 | 18,87 | 0,40 | 0 |
| 8 | Rotation | 59,96 / 19,99 | 1,09 / 1,28 / 1,83 | 0 | 2,92 | 76,75 / 15,15 | 17,38 | 0,42 | 0 |
| 8 | DB lỗi kết nối | 59,96 / 19,99 | 1,19 / 1,47 / 2,24 | 0 | 2,34 | 76,00 / 14,63 | 17,53 | 0,41 | 0 |
| 8 | Bão hòa queue | 59,93 / 19,98 | 1,16 / 1,46 / 1,73 | 0 | 23,21 | 75,85 / 14,87 | 18,50 | 0,42 | 0 |
| 64 | Không | 59,93 / 19,98 | 8,25 / 9,48 / 11,11 | 0 | 24,18 | 87,83 / 19,76 | 25,43 | 25,11 | 0 |
| 64 | Đăng ký + login | 60,05 / 19,97 | 8,10 / 9,55 / 12,29 | 0 | 29,26 | 89,38 / 19,03 | 25,82 | 24,19 | 0 |
| 64 | Login sai | 59,95 / 19,98 | 8,40 / 9,84 / 10,82 | 0 | 36,68 | 89,55 / 20,33 | 27,90 | 24,79 | 0 |
| 64 | Rotation | 60,02 / 19,96 | 8,53 / 9,99 / 56,83 | 2 | 27,70 | 90,23 / 23,23 | 27,93 | 24,81 | 0 |
| 64 | DB lỗi kết nối | 59,96 / 19,99 | 8,01 / 10,03 / 10,93 | 0 | 23,41 | 88,90 / 16,44 | 25,41 | 24,84 | 0 |
| 64 | Bão hòa queue | 60,08 / 19,98 | 8,16 / 9,73 / 11,22 | 0 | 33,76 | 90,73 / 21,67 | 25,23 | 25,09 | 0 |

Baseline guest trước thay đổi đo 60,05/20,10 Hz ở 8 client và 59,98/19,99 Hz ở 64 client, với full tick p95 1,04/8,53 ms và p99 1,27/11,36 ms. Lượt guest 64 client có một overrun. Baseline trong bảng phía trên dùng auth-enabled với không lưu lượng HTTP.

Cả ma trận giữ trong ngưỡng 59–61 tick/s, 19–21 snapshot/s, p95 dưới 10 ms và p99 dưới 16,67 ms khi tham chiếu Phase 2. Lượt rotation 64 client có 2 overrun, khoảng 0,42% và vượt mục tiêu 0,1%. Hai lượt lặp đều có 0/480 overrun. Tick p95/p99/max lần lượt là 5,33/5,86/6,92 và 7,75/9,49/10,18 ms. Refresh p95 tương ứng 9,44 và 7,25 ms. Giữ cả lượt đầu và lượt lặp trong dữ liệu. Các lượt local ngắn chưa giải thích spike và chưa chứng minh tải dài hạn. CPU trong lượt login lỗi ở 64 client tăng từ 24,18% ở đối chứng lên 36,68% của một core. [Ngưỡng tham chiếu Phase 2](../PHASE_2_ACCEPTANCE.md)

### Độ trễ HTTP và DB

Đơn vị ms, thời gian đo trong server. Cột DB là p95 của một thao tác repository hoặc transaction, gồm đợi pool và kết nối khi có. Hàng lỗi DB dùng kết nối bị từ chối ở một địa chỉ loopback riêng. Khởi động auth qua entry point thông thường yêu cầu DB sẵn sàng.

| Tải | Mẫu mỗi lượt | HTTP p50/p95/max với 8 client | HTTP p50/p95/max với 64 client | DB p95, 8 / 64 |
| --- | --- | ---: | ---: | ---: |
| Đăng ký `201` | 5 | 33,61/67,31/67,31 | 36,71/66,15/66,15 | 38,90 / 36,76 chung với login |
| Login `200` | 5 | 35,18/36,29/36,29 | 37,53/38,78/38,78 | 38,90 / 36,76 chung với đăng ký |
| Login sai `401` | 24 theo nhóm 4 | 64,51/80,57/85,26 | 73,75/102,33/108,51 | 34,59 / 40,77 |
| Refresh `200` | 20 tuần tự, sau một register/login | 5,69/6,71/7,41 | 3,55/6,86/13,36 | 5,76 / 12,13 |
| Login khi DB lỗi `503` | 6 | 1,64/5,96/5,96 | 1,73/7,65/7,65 | 2,63 / 6,98 |
| Login burst đã verify `401` | 10 / 11 | 115,70/175,04/175,04 | 122,91/202,76/202,76 | 40,24 / 41,99 chung với 503 |
| Login burst bị từ chối `503` | 14 / 13 | 0,32/40,85/40,85 | 0,41/42,68/42,68 | 40,24 / 41,99 chung với 401 |

Burst tạo 24 login đồng thời trong mỗi lượt. 8 client ghi 12 `DB_BUSY` và 2 `AUTH_HASH_BUSY`. 64 client ghi 12 `DB_BUSY` và 1 `AUTH_HASH_BUSY`. Cả hai giữ tối đa 2 hash đang chạy, 8 đang đợi và đều về 0. Login lỗi theo nhóm nhỏ dùng tối đa 2 phần tử queue. Hash p50/p95/max trong lượt login lỗi là 37,12/40,09/40,53 ms ở 8 client và 38,80/50,36/52,35 ms ở 64 client. Không có client gameplay khỏe bị ngắt và toàn bộ 12 lượt dọn tài nguyên sạch.

## Tái lập và phạm vi thay đổi

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
npm.cmd audit
npm.cmd run benchmark -- --clients 8,64 --scenario pve --warmup 2 --duration 8 --cooldown 1
npm.cmd run benchmark:auth
npm.cmd run benchmark:auth -- benchmarks/results/phase32/rotation-repeat-1 rotation 64
```

Đặt `TEST_DATABASE_URL` theo `.env.example` trước khi chạy test DB và benchmark auth. JSON của lượt này được lưu thử nghiệm trong `benchmarks/results/phase32/`, gồm baseline guest, ma trận, mẫu hash và hai lượt lặp. Thư mục kết quả nằm trong Git ignore.

- Tạo `src/server/auth/{config,http,password,policy,service,tokens}.ts`, `vite.config.ts`, `tests/auth.test.ts`, `tests/database/authentication.test.ts` và `scripts/benchmark/authentication.mjs`.
- Sửa `.env.example`, `package.json`, `package-lock.json`, `src/server/{GameServer,index}.ts`, `src/server/db/repositories.ts` và `scripts/benchmark/{run,worker}.mjs`.
- Tạo tài liệu API, thiết kế triển khai và báo cáo này. Cập nhật README, Architecture, Network Protocol, Decisions, Progress, Roadmap và Requirements Traceability. Sáu migration, 51 cột nguồn và từ điển học thuật giữ nguyên.

Nghiệm thu local phần Authentication HTTP. Phần đo hiệu năng dài hạn và vận hành production còn mở. Ranh giới Phase 3.3 gồm xác thực WebSocket admission, binding socket với account/session và thu hồi quyền runtime khi session đổi trạng thái. [Thiết kế và giới hạn](../design/AUTHENTICATION_IMPLEMENTATION.md) · [Hợp đồng HTTP](../design/AUTHENTICATION_API.md)
