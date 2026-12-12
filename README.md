# GGD

Nền PostgreSQL chạy độc lập với game. Giữ `DATABASE_URL` và `TEST_DATABASE_URL` trỏ tới hai database local riêng trong `.env.local`. Với môi trường đã cấu hình, kiểm tra bằng `npm.cmd run db:health` và `npm.cmd run db:migrate:status`. [Thiết lập, backup/restore và kết quả](docs/design/POSTGRESQL_FOUNDATION.md)

Nguyên mẫu game hành động 2D viết bằng TypeScript, Vite và Canvas. Chế độ online dùng một máy chủ WebSocket để mô phỏng di chuyển và đồng bộ đấu trường. Chế độ luyện tập offline giữ nguyên các cơ chế chiến đấu của nguyên mẫu.

## Chạy trên máy local

Yêu cầu Node.js 24 trở lên và npm. Máy chủ và bộ kiểm thử chạy trực tiếp TypeScript bằng tính năng type stripping của Node.js. [Tài liệu Node.js](https://nodejs.org/docs/latest-v24.x/api/typescript.html)

```sh
npm ci
npm run dev
```

Mở địa chỉ Vite in ra trong terminal, mặc định là `http://localhost:5173/`. Trên Windows có thể dùng `npm.cmd` thay cho `npm` nếu PowerShell chặn script `npm.ps1`.

| Lệnh | Tác dụng |
| --- | --- |
| `npm run dev` | Khởi động client và máy chủ trong cùng một terminal |
| `npm run dev:client` | Chỉ chạy Vite |
| `npm run dev:server` | Chạy máy chủ WebSocket và Authentication HTTP nếu đã bật |
| `npm run typecheck` | Kiểm tra TypeScript của client, shared, server và test |
| `npm test` | Chạy hồi quy gameplay, WebSocket và các ca auth độc lập |
| `npm run test:db` | Xác minh PostgreSQL, Authentication, Character API và WebSocket xác thực |
| `npm run build` | Typecheck toàn dự án và xuất client Vite vào `dist/` |
| `npm run preview` | Xem bản build Vite. Chạy máy chủ WebSocket riêng để chơi online |

Máy chủ mặc định lắng nghe tại `127.0.0.1:8080`. Để thay cổng, tạo file `.env.local` tại root với các giá trị tương ứng rồi khởi động lại. Vite đọc `VITE_WS_URL` khi chạy dev hoặc build.

```dotenv
WQL_SERVER_HOST=127.0.0.1
WQL_SERVER_PORT=8081
VITE_WS_URL=ws://127.0.0.1:8081
GAME_MODE=pve
```

## Giao diện tài khoản Phase 3.6A

1. Dùng DB dev theo hướng dẫn PostgreSQL và cấu hình `DATABASE_URL` trong `.env.local`.
2. Chạy `npm run db:migrate:status` bằng cấu hình runtime. Nếu còn migration pending, dùng `npm run db:migrate` với `MIGRATION_DATABASE_URL` trỏ cùng database bằng role migrator riêng. Chỉ tạo `JWT_SECRET` khi chưa thiết lập bằng `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. [Quyền PostgreSQL và chuyển cấu hình](docs/security/DATABASE_PRIVILEGES.md)
3. Đặt `AUTH_ENABLED=true`, `VITE_WS_AUTH=true` và `AUTH_ALLOWED_ORIGIN` khớp URL Vite. Ví dụ local mặc định là `http://localhost:5173`. Khởi động bằng `npm run dev`.
4. Mở trang Vite để đăng ký, đăng nhập hoặc luyện tập. Tải lại trang khôi phục phiên còn hợp lệ và tải danh sách nhân vật thuộc tài khoản. [Giao diện xác thực và kiểm thử](docs/design/AUTHENTICATION_UI.md) · [Hệ thống giao diện](docs/design/UI_DESIGN_SYSTEM.md)

## Chọn và tạo nhân vật Phase 3.6B

Sau khi đăng nhập, chọn một nhân vật để xem cảnh giới và thuộc tính gốc, hoặc mở form tạo nhân vật. Đặt `CHARACTER_PROFILE=development` cho backend để mở tạo Kiếm Tu. Danh mục hiển thị Pháp Tu và Trận Sư ở trạng thái chưa mở tạo. Sảnh có đường luyện tập offline và đăng xuất. [Giao diện nhân vật và lệnh kiểm thử](docs/design/CHARACTER_UI.md)

## Vào thế giới Phase 3.6C

Chọn nhân vật và bấm **Vào thế giới** khi chi tiết đã tải. Màn chuẩn bị hiển thị tiến trình kết nối, xác thực và đồng bộ. Trong game bấm **Escape** để xem điều khiển, tiếp tục, về danh sách hoặc đăng xuất. Khi kết nối gián đoạn, client tắt thao tác và thử lại theo chính sách hiện có. [Vào thế giới](docs/design/WORLD_ADMISSION_UI.md) · [Trình đơn, nối lại và lệnh kiểm thử](docs/design/CONNECTION_UX.md)

## Nhân vật và WebSocket xác thực Phase 3.4

Đặt `VITE_WS_AUTH=true` cùng `AUTH_ENABLED=true` và khởi động lại Vite. Proxy Vite chuyển tiếp `/api/auth`, `/api/characters` và `/play` cùng origin. Nếu đã đặt `VITE_WS_URL`, dùng URL xác thực kết thúc bằng `/play`. Tuyến kiểm thử Vite dev `/?characterDev=1` dùng Character ID đã chọn trong JOIN và tự renew trên cùng kết nối.

Profile khởi tạo đang chờ duyệt sản phẩm. Để xác minh nhánh gameplay nhân vật trong schema cô lập, chạy `node --env-file=.env.local scripts/benchmark/character-browser.mjs --finalization --launcher`. [Character API](docs/design/CHARACTER_API.md) · [Thiết kế và profile](docs/design/CHARACTER_MANAGEMENT.md)

`AUTH_ENABLED=false` và `VITE_WS_AUTH=false` mở nút chơi khách trên Welcome và tuyến `/?mode=guest`. Luyện tập offline mở từ Welcome hoặc `/?mode=offline`. Chạy `npm run dev:client` nếu chỉ cần luyện tập. Test DB và `npm run benchmark:ws-auth` yêu cầu `TEST_DATABASE_URL` local riêng. [Hợp đồng HTTP](docs/design/AUTHENTICATION_API.md) · [Giao thức WebSocket xác thực](docs/design/AUTHENTICATED_WEBSOCKET.md) · [Benchmark](docs/benchmarks/AUTHENTICATED_WEBSOCKET.md)

## Thử multiplayer

Với WebSocket xác thực, JOIN lại trong grace có thể khôi phục điều khiển cùng entity và UUID sau ACK. Khi entity đã hết hạn hoặc backend khởi động lại, JOIN tạo Player từ X/Y đã commit. Backend tự lưu tọa độ thay đổi theo kỳ 30 giây. Chạy Chrome kiểm autosave, resume và restart bằng `node --env-file=.env.local scripts/benchmark/character-browser.mjs --resume`. [Chính sách resume](docs/design/CHARACTER_RESUME.md) · [Kết quả benchmark](docs/benchmarks/CHARACTER_RESUME.md)

1. Bật guest dev và mở tuyến Vite `/?mode=guest` trong hai cửa sổ trình duyệt, có thể dùng hai kích thước khác nhau.
2. Kiểm tra mỗi cửa sổ báo hai người chơi. Tam giác xanh dương là nhân vật của cửa sổ hiện tại. Tam giác xanh lá là người chơi còn lại.
3. Dùng WASD hoặc phím mũi tên để di chuyển, Space để nhảy và Shift để dash. Dash theo hướng đang di chuyển hoặc hướng nhân vật đang nhìn khi đứng yên.
4. Đến gần dummy màu đỏ và bấm chuột trái để chém. Bấm lại gần cuối pha thu đòn hoặc ngay sau khi thu đòn để nối ba nhịp. Thử nhảy rồi chém để dùng chuỗi trên không. Khi dummy sắp chạm đòn, bấm **E** hoặc **chuột phải** để parry. Cả hai cửa sổ thấy hiệu ứng xác nhận khi máy chủ xử lý thành công.
5. Ngắm dummy rồi bấm **2** để dùng **Tam Kiếm Trận**. Cả hai cửa sổ thấy ba phi kiếm, hiệu ứng trúng và HP do máy chủ xác định. Trong PvE, phi kiếm của người chơi chỉ gây sát thương lên dummy.
6. Đóng một cửa sổ và mở lại. Phiên mới thấy HP hiện tại của dummy và phi kiếm còn hoạt động. Người chơi còn lại thấy nhân vật cũ và phi kiếm của phiên đó biến mất.
7. Chọn **Luyện tập offline** hoặc thêm `?mode=offline` vào URL để thử đầy đủ kỹ năng của bản gốc. Chế độ này chạy khi máy chủ WebSocket đã tắt.

Dummy phản công người còn HP gần nhất trong tầm. Di chuyển ra khỏi vùng báo đòn, dash hoặc nhảy đủ cao để né. Dummy và người chơi gục ở 0 HP rồi trở lại điểm spawn với đầy HP sau 0,6 giây. Trạng thái nằm trong RAM và mỗi lần kết nối lại cấp một ID người chơi mới.

## Bật PvP

Máy chủ mặc định chạy **PvE**. Đặt `GAME_MODE=pvp` trong `.env.local` rồi khởi động lại bằng `npm run dev` hoặc `npm run dev:server`. Đặt `GAME_MODE=pve` hoặc bỏ biến và khởi động lại để trở về PvE. Cả hai client hiển thị **PvP bật** khi máy chủ chạy PvP. Mở hai cửa sổ để thử chém, parry cận chiến và Tam Kiếm Trận vào người chơi khác. Dummy vẫn hoạt động trong cả hai chế độ. Liên kết **Luyện tập offline** mở bản luyện tập riêng.

## Benchmark WebSocket

```powershell
npm run benchmark:smoke
npm run benchmark -- --clients 1,8,16,32,64 --scenario movement,pvp --warmup 2 --duration 6
npm run benchmark:full
npm run benchmark:soak
npm run benchmark:fairness
```

Benchmark tự mở server loopback và các client WebSocket. JSON mỗi lượt, CSV và Markdown tổng hợp nằm trong `benchmarks/results/` mặc định. Dùng `npm run benchmark -- --help` để xem tham số và `--output <đường-dẫn>` để đổi thư mục. Suite kiểm thử thông thường chỉ chạy các bài xác minh ngắn. [Phương pháp](docs/BENCHMARK_METHODOLOGY.md) · [Baseline đã đo](docs/benchmarks/BASELINE.md)

```powershell
npm run benchmark -- --scenario slow --clients 64 --traffic pvp --slow-clients 8 --warmup 2 --duration 8 --cooldown 0 --repetitions 2 --output benchmarks/results/phase25b/after
npm run benchmark:soak -- --slow-clients 8 --slow-start 2 --slow-stagger 0.25 --slow-pause 4 --slow-reconnect --output benchmarks/results/phase25b/after
```

Phép đo slow dùng socket dừng đọc thật và báo riêng nhóm client khỏe. [Báo cáo Phase 2.5B](docs/benchmarks/NETWORK_STABILITY.md)

Trình duyệt hiện đề nghị snapshot compact JSON v1. Client cũ tiếp tục nhận snapshot legacy trong cùng đấu trường. Benchmark có thể chọn `--format legacy` hoặc `--format compact` để đối chiếu. [Kết quả Phase 2.5C và lệnh tái lập](docs/benchmarks/SNAPSHOT_OPTIMIZATION.md)

```powershell
npm.cmd run benchmark -- --format compact --clients 8 --scenario pvp --uplink 100 --downlink 25 --jitter 5 --warmup 2 --duration 6
npm.cmd run benchmark:responsiveness -- --up 50 --down 50 --jitter 15
npm.cmd run benchmark:parry
```

Bộ đo trình duyệt dùng Chrome headless. Dùng `--chrome` hoặc `GGD_CHROME` nếu Chrome nằm ngoài đường dẫn cài mặc định trên Windows. [Kết quả Phase 2.5D và lệnh tái lập](docs/benchmarks/LATENCY_RESPONSIVENESS.md)

```powershell
npm.cmd run benchmark:balance -- --trials 40 --seed 2025
npm.cmd run benchmark:parry -- --phase25e --trials 8
node scripts/benchmark/duel-network.mjs --trials 4
```

Phase 2.5E tách đối chiếu thứ tự đòn cùng tick, fixture mạng bất đối xứng và phép đo cue trên Canvas. [Fairness và cân bằng PvP](docs/benchmarks/PVP_FAIRNESS_BALANCE.md)

### Nghiệm thu Phase 2

```powershell
npm.cmd run benchmark:acceptance -- --suite matrix
npm.cmd run benchmark:acceptance -- --suite stress
npm.cmd run benchmark:acceptance -- --suite impairment
npm.cmd run benchmark:acceptance -- --suite soak --case a,b
```

Mỗi lần chạy ghi manifest và giữ kết quả riêng trong `benchmarks/results/phase25f/`. Thời lượng mặc định của ma trận là 105 lượt × 75 giây trước overhead. Các suite đo tải tách khỏi `npm test`. [Phạm vi và lệnh tái lập](docs/benchmarks/FINAL_STRESS_TEST.md) · [Trạng thái nghiệm thu](docs/PHASE_2_ACCEPTANCE.md)

[Kiến trúc](docs/ARCHITECTURE.md) · [Giao thức](docs/NETWORK_PROTOCOL.md) · [Tiến độ](docs/PROGRESS.md) · [Quyết định](docs/DECISIONS.md) · [Lộ trình](docs/ROADMAP.md)

## Phase 3.5C · Lưu vị trí cuối và tắt máy chủ

Khi nhân vật xác thực hết thời gian giữ entity hoặc backend nhận shutdown, server lưu X/Y authoritative nếu cần. Sau khi mở lại, JOIN xác thực nạp X/Y đã commit, cấp UUID mới và yêu cầu ACK. Với `npm run dev`, Ctrl+C yêu cầu backend drain qua IPC. Báo cáo shutdown tách projection đã xác nhận, tương đương qua đọc recovery và chưa xác nhận. [Thiết kế](docs/design/CHARACTER_FINALIZATION.md) · [Kết quả kiểm chứng](docs/benchmarks/CHARACTER_FINALIZATION.md)

Phase 3.5D xác minh vòng đời lưu vị trí dưới tải và fault DB. [Cổng nghiệm thu và lệnh tái lập](docs/benchmarks/PERSISTENCE_ACCEPTANCE.md) · [Phạm vi nghiệm thu Phase 3.5](docs/PHASE_3_5_ACCEPTANCE.md)


## Phase 3.6D

Phase 3.6D rà soát khả năng tiếp cận, thứ tự Tab, cách ly input và vòng đời vào/rời thế giới. Xem lệnh chạy lại, ma trận và bằng chứng ở [Nghiệm thu Phase 3.6](docs/PHASE_3_6_ACCEPTANCE.md).
