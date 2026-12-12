# Giao diện chọn và tạo nhân vật Phase 3.6B

## Vòng đời

`Application` quản lý đăng nhập, khôi phục và đăng xuất. Trong nhánh đã xác minh tài khoản, `CharacterFlow` điều phối ba trạng thái.

| Trạng thái | Hành vi |
| --- | --- |
| `CHARACTER_LOADING` | Tải roster và danh mục. Hiển thị trạng thái đang tải hoặc lỗi kèm nút thử lại. Roster rỗng chỉ xuất hiện sau khi API trả mảng rỗng thành công. |
| `CHARACTER_SELECT` | Hiển thị tên tài khoản, số nhân vật, danh sách thuộc tài khoản và chi tiết. Nút tạo bị khóa khi số nhân vật đạt quota từ server. |
| `CHARACTER_CREATE` | Xem danh mục, kiểm tra tên, chọn hệ phái có quyền tạo và gửi một POST. Có đường về roster khi chưa gửi. |

Giao diện DOM nhân vật tải động khi cần. Một `AuthClient` dùng chung cho luồng tài khoản và `CharacterClient`. API đọc roster trước rồi tải tối đa hai danh mục song song. Danh mục được giữ trong vòng đời tài khoản và dùng lại khi đổi màn. Chi tiết dùng tối đa một request đang chạy và một ID mới nhất đang chờ. Chọn lại cùng ID khi đang tải hoặc đã xác minh chi tiết dùng kết quả hiện tại. Một lần khôi phục token được dùng cho GET bị 401. POST không được gửi lại tự động.

Logout, hết phiên, đổi danh tính và hủy ứng dụng xóa dữ liệu nhân vật, selection và hủy request theo `AbortSignal`. Kết quả hoàn tất sau khi hủy bị bỏ qua. Logout giữ phiên đích từ trước khi chờ refresh, kể cả khi một request đọc vừa nhận cookie thuộc phiên khác. 404 trên detail xóa lựa chọn và bỏ hàng đã lỗi khỏi danh sách hiển thị. Nhà cung cấp socket chỉ xuất hiện trong module gameplay. Handoff kiểu `SelectedCharacter` chứa `accountId` và `characterId` sau khi có chi tiết đúng ID, để Phase 3.6C tiếp tục kiểm quyền qua JOIN. [Kiến trúc](../ARCHITECTURE.md)

## Roster, chi tiết và danh mục

- Roster dùng UUID làm khóa. Tên, hệ phái, cảnh giới, tầng và cấp độ lấy từ DTO và đối chiếu danh mục theo ID. Người dùng chọn nhân vật chủ động. Lựa chọn có nhãn chữ và `aria-pressed`.
- Chi tiết hiển thị kinh nghiệm dưới dạng chuỗi thập phân chính xác, kể cả trên giới hạn số nguyên an toàn của JavaScript. Tỷ lệ chí mạng theo thang 0–1 và hệ số sát thương chí mạng giữ cách biểu diễn NUMERIC. Khung thuộc tính gốc hiển thị HP, MP, tấn công, phòng thủ và tốc độ từ server. API chi tiết hiện chưa cung cấp tên bản đồ hoặc ngưỡng XP.
- Catalog dùng `GET /api/characters/classes` và `GET /api/characters/realms`. Kiếm Tu có hình tam giác, Pháp Tu có vòng tròn, Trận Sư có lục giác. Preview SVG nội tuyến dùng tĩnh, cùng token và kiểu khung Phase 3.6A. Hệ phái chưa mở vẫn xem được mô tả. Chỉ mục có `creationAvailable` mới bật gửi.
- HTTP GET roster thêm header tùy chọn `Character-Quota` từ profile đang hoạt động. Mảng JSON cũ giữ cấu trúc. Với profile phát triển, UI hiển thị số đã tạo trên giới hạn server là ba. Transaction backend vẫn kiểm quota theo account khi tạo. [Character API](CHARACTER_API.md)

## Tạo nhân vật và kết quả chưa xác nhận

Tên dùng cùng hàm kiểm tra ở client và server. Hàm chuẩn hóa NFC, bỏ khoảng trắng ở biên, gom các dấu cách ASCII liên tiếp, đếm 3–32 Unicode code point, yêu cầu bắt đầu bằng chữ cái, và kiểm các nhóm ký tự cùng dấu phân cách của chính sách hiện có. IME được theo dõi từ compositionstart đến compositionend để chặn gửi sớm. UI hiển thị số ký tự sau chuẩn hóa và chỉ gửi tên cùng class ID từ catalog.

HTTP 201 kích hoạt tải lại roster rồi chọn ID mới và xác minh chi tiết riêng. Nếu tải lại lỗi, ID đã tạo được giữ trong bộ nhớ cho lần thử đọc tiếp theo. 409 trùng tên hiển thị lỗi tại form. 409 quota tải lại roster để giải quyết dữ liệu cũ do phiên khác tạo đồng thời. 429 hiển thị thời điểm được thử lại và giới hạn được giữ khi chuyển màn. Lỗi profile và hệ phái lấy thông báo an toàn từ mã triển khai. Với timeout, mất phản hồi hoặc lỗi có kết quả ghi chưa rõ, UI khóa POST. Người dùng tải lại roster để đối soát trước khi mở một lượt tạo khác.

Tên, lỗi và DTO xuất hiện qua textContent. Server xác minh theo account từ bearer và quyết định quyền sở hữu, tính duy nhất, quota cùng chỉ số khởi tạo. Không có game socket, Canvas, loop render hoặc lưu credential bền vững trên màn nhân vật. Không có nút Vào thế giới đang hoạt động. Offline và guest đi qua các tuyến riêng.

## Xác minh

| Hạng mục | Kết quả |
| --- | --- |
| Đường cơ sở | Typecheck, Vite build, 148/148 test thường, 52/52 PostgreSQL/WebSocket, PostgreSQL 18.6. |
| Hồi quy | Typecheck và Vite build đạt. 162/162 test thường gồm 14 ca mới. 52/52 PostgreSQL/WebSocket gồm kiểm tra header quota ở profile bật và tắt. 7 bảng, 51 cột, 6 migration. |
| Chrome | Tài khoản thử và schema riêng trên ggd_test. Kiểm Welcome, login, roster rỗng, catalog thế giới, ba SVG, validation, IME, tạo tiếng Việt NFC, đối chiếu stats PostgreSQL, trùng tên, mất phản hồi sau ghi thật, quota bị lấp bởi phiên khác, BIGINT và render tên chứa markup dưới dạng chữ. |
| Vòng đời | Chrome khôi phục roster sau reload, xác minh 404 khác chủ, đổi tài khoản, logout, mất backend và thử lại sau restart. Roster đầu tiên gửi 3 GET, mỗi endpoint một lần. Không có yêu cầu danh mục lặp khi đổi màn trong cùng vòng đời tài khoản. Canvas, listener gameplay và socket đều bằng 0 trên màn tài khoản hoặc nhân vật. |
| Bố cục | 1920 × 1080, 1600 × 900, 1366 × 768, 1280 × 720, 390 × 640, 640 × 360 và zoom Chrome 200%. Kiểm tra cuộn tới nút gửi, điều hướng và tràn ngang. |
| Compact PvP | 8 client, 60 giây, 25/25 cổng. Full tick p95/p99 1,07/1,19 ms, 0 overrun trên 3.600 mẫu. Hồi quy harness giữ UUID khi renewal và xác nhận final save, fresh JOIN cùng checkpoint sau restart. |
| Bundle | Baseline JS đầu 10,01 kB gzip, CSS 2,25 kB, gameplay 14,41 kB. Sau triển khai JS đầu 12,64 kB, chunk màn nhân vật 3,53 kB, CSS 2,97 kB, gameplay 13,79 kB. Không thêm dependency. |

Một lượt `npm test` chạy cùng Chrome và DB có lỗi đếm kết nối trong kiểm thử load client. Hai lượt chạy riêng sau đó đạt toàn bộ. Chrome UI nhân vật đạt 7 nhóm kiểm tra, có 16 ảnh. Chrome hồi quy tài khoản đạt 9 nhóm, có 13 ảnh. Cả hai ghi nhận 0 lỗi console bất ngờ. [JSON và ảnh nhân vật](../../benchmarks/results/phase36b/browser/2026-12-05T16-26-21-646Z/results.json) · [Hồi quy tài khoản](../../benchmarks/results/phase36b/auth-regression/2026-12-05T16-26-33-198Z/results.json) · [Harness nhân vật](../../benchmarks/results/phase36b/character-harness/2026-12-05T16-21-58-338Z.json) · [Compact PvP](../../benchmarks/results/phase36b/compact-pvp/resume-normal-8-1.json)

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/character-ui-browser.mjs
node --env-file=.env.local scripts/benchmark/auth-ui-browser.mjs
node --env-file=.env.local scripts/benchmark/character-browser.mjs benchmarks/results/phase36b/character-harness --finalization --launcher
$env:GGD_BENCH_COUNTS = '8'
$env:GGD_BENCH_REPETITIONS = '1'
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase36b/compact-pvp finalization-ordinary
```

Để dùng UI, bật auth cho Vite và backend, cấu hình origin cùng địa chỉ trang, và dùng `CHARACTER_PROFILE=development` nếu muốn tạo Kiếm Tu. Chrome có thể đặt qua `GGD_CHROME`. [Khởi động local](../../README.md) · [FR06–FR08 và BR07–BR10](REQUIREMENTS_TRACEABILITY.md)

## Phạm vi và tích hợp tiếp theo

Cập nhật Phase 3.6C. Nút **Vào thế giới** bật khi có selection đã xác minh. `Application` chụp Character ID và thế hệ danh tính rồi chuyển sang vòng đời gameplay. Khi rời thế giới, roster đọc lại qua API cùng phiên còn hiệu lực. [Handoff và loading](WORLD_ADMISSION_UI.md)

**LOCALLY ACCEPTED cho Phase 3.6B.** Phạm vi gồm roster, chi tiết và tạo nhân vật trong profile phát triển. Phase 3.6C tiếp nhận ID đã xác minh từ sảnh và giữ AUTH, ownership, JOIN, snapshot ACK cùng vòng đời kết nối ở biên gameplay. Cấu hình chỉ số hiện tại còn mang tính thử nghiệm. Bằng chứng UI giới hạn ở Chrome loopback. Phần kiểm tra trình đọc màn hình, môi trường HTTPS và trình duyệt khác thuộc các lượt xác minh sau.

## Tệp triển khai

Thêm `CharacterFlow.ts`, `characterScreens.ts`, `characterPresentation.ts` và `dom.ts`. Bổ sung test lifecycle và harness Chrome cho nhân vật. Cập nhật `Application`, `AuthClient`, `CharacterClient`, entry, shell, CSS, quy tắc tên dùng chung và header roster ở handler HTTP. Harness auth dùng lại fixture Chrome cùng schema cô lập. README, kiến trúc, quyết định, tiến độ, lộ trình, hệ thống UI, hợp đồng Character API và truy vết được cập nhật cùng pha.


## Phase 3.6D

Roster và mô tả hệ phái hỗ trợ ngắt dòng hẹp. Thông báo tải chi tiết chỉ cập nhật DOM khi văn bản đổi. Form tạo tiếp tục đếm code point theo cùng hàm xác thực đã dùng. [Bằng chứng Phase 3.6D](../benchmarks/UI_ACCEPTANCE.md)
