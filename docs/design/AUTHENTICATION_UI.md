# Giao diện xác thực Phase 3.6A

## Khởi động và vòng đời

`main.ts` chọn tuyến trang. Trang chính dùng một `Application` điều phối trạng thái, một `AuthClient` khi bật xác thực và một màn DOM đang mount. Mỗi màn sở hữu listener qua `AbortController`. Unmount hủy listener, đặt lại trường form và gỡ cây DOM. Controller đánh số lần đổi màn, chỉ nhận kết quả của màn hiện tại và chặn gửi trùng trên toàn ứng dụng. Nếu một login đã phát hành phiên sau khi người dùng rời form, client thử thu hồi phiên đó. Cleanup hủy hẹn giờ và vô hiệu hóa cập nhật đến muộn.

| Trạng thái | Chuyển tiếp |
| --- | --- |
| `BOOTSTRAP` | Sảnh nếu xác minh được phiên. Welcome nếu thiếu phiên, bị từ chối hoặc lỗi dịch vụ. |
| `WELCOME` | Login, Register, thử khôi phục lại nếu lần trước gặp lỗi dịch vụ, hoặc mở tuyến luyện tập. Khi auth tắt có thêm hành động mở guest. |
| `LOGIN` | Sảnh khi phiên hợp lệ. Welcome và Register qua điều hướng. Welcome kèm thử khôi phục nếu login đã cấp phiên nhưng đọc danh tính gặp lỗi tạm thời. |
| `REGISTER` | Login kèm xác nhận sau HTTP 201. Có đường về Welcome và Login. |
| `AUTHENTICATED_LOBBY` | Welcome sau logout. Màn phiên hết hạn khi tới hạn tuyệt đối. Luyện tập mở qua tuyến riêng. |
| `SESSION_EXPIRED` | Login hoặc Welcome. |
| Offline và guest | Tuyến riêng tải động `gameplay.ts`. Tuyến `/?characterDev=1` dành cho kiểm thử trên Vite dev với auth bật. |

Canvas, Input, RAF và timer gửi input chỉ được tạo ở tuyến gameplay. Cleanup giải phóng các listener, RAF, timer và socket của tuyến. Với guest dev, dùng `AUTH_ENABLED=false`, `VITE_WS_AUTH=false` và `/?mode=guest`. `/?mode=offline` nạp trực tiếp mô phỏng luyện tập, hoạt động với Vite chạy độc lập. Sảnh tài khoản chỉ giữ thông tin phiên đã được API kiểm tra. Chọn nhân vật, đọc roster và truyền Character ID vào luồng admission sẽ được tích hợp ở các pha UI sau.

## Đăng ký và đăng nhập

- Đăng ký gửi chính xác `username`, `email`, `password` và `confirmPassword` đến `POST /api/auth/register`. HTTP 201 đưa người dùng về Login. Nếu mất phản hồi hoặc quá hạn, form báo kết quả chưa xác nhận. Người dùng chủ động quyết định thao tác kế tiếp.
- Đăng nhập gửi `identifier` và `password` đến `POST /api/auth/login`. App đọc `GET /api/auth/session` bằng bearer để lấy username và thời hạn phiên. Sảnh hiển thị username bằng DOM text. Chỉ state thành công mới mở sảnh.
- Các kiểm tra thuần trong `src/shared/authFields.ts` dùng chung ở UI và backend. Username gồm 4–32 ký tự ASCII thuộc nhóm chữ cái, chữ số và gạch dưới. Email đi theo định dạng hiện có. Mật khẩu đếm 15–128 Unicode code point, giữ nguyên khoảng trắng và so khớp xác nhận chính xác. Backend vẫn kiểm shape, áp dụng canonical hóa định danh và quyết định ghi PostgreSQL. [Hợp đồng HTTP](AUTHENTICATION_API.md)

## Phiên và đăng xuất

- Khi auth bật, bootstrap dùng `AuthClient.session()`. Nếu thiếu access token, client lấy JWT qua `POST /api/auth/refresh` rồi gọi `GET /api/auth/session`. Refresh chạy một lần trong mỗi context và dùng Web Locks khi Chrome hỗ trợ. Welcome có hành động thử khôi phục thủ công khi dịch vụ tạm thời gián đoạn. Sảnh dùng JWT theo nhu cầu và theo dõi hạn tuyệt đối từ API.
- JWT nằm trong bộ nhớ và đi qua header bearer cùng origin. Cookie refresh do backend quản lý với `HttpOnly`, `SameSite=Strict` và path `/api/auth`. Cấu hình HTTPS dùng `Secure`. Harness dùng HTTP loopback có `Secure=false` theo chính sách hiện tại. Form và bằng chứng kiểm thử giữ bí mật thông tin xác thực.
- Logout khóa các thao tác trên sảnh, dùng bearer còn hạn hoặc refresh một lần nếu gần hết hạn, rồi gọi `POST /api/auth/logout`. Client kiểm session ID khi refresh cho logout để tránh thu hồi session khác nếu tab khác vừa đổi cookie. HTTP 204 xác nhận thu hồi và xóa cookie. Khi mất kết nối hoặc có lỗi, app xóa quyền cục bộ và báo chưa xác nhận thu hồi server. Cookie có thể còn hiệu lực và được khôi phục ở lần tải trang sau.
- Login sai dùng một thông báo chung. Conflict chỉ nêu tên đăng nhập hoặc email đã được sử dụng. HTTP 429 và lỗi bận có `Retry-After` khóa thao tác tương ứng đến hạn, kể cả khi người dùng chuyển form rồi quay lại. Lỗi trường, Origin, unauthorized, lớp HTTP/hash/DB bận, DB gián đoạn, timeout, lỗi mạng và lỗi bất ngờ có thông báo tiếng Việt. UI chỉ hiển thị chuỗi đã định nghĩa. Backend xét quyền sở hữu và ACK như trước ở tuyến kiểm thử admission.

## Xác minh local

| Kiểm tra | Kết quả |
| --- | --- |
| Đường cơ sở | Typecheck và Vite build đạt. 136/136 test thường và 52/52 mục PostgreSQL/WebSocket. PostgreSQL 18.6, sáu migration đã áp dụng. Test nền xác minh bảy bảng nghiệp vụ và 51 cột. |
| Hồi quy | 148/148 test thường sau khi thêm 12 ca. 52/52 mục PostgreSQL/WebSocket trên schema cô lập. Typecheck và build đạt. |
| Chrome thật | Chrome 158.0.8127.108 qua CDP trên loopback. Ca kiểm thử mở Welcome, đăng ký, lỗi form, 409, login sai và đúng, xoay cookie khi reload, 429/Retry-After, logout, thu hồi kiểm lại bằng PostgreSQL, phiên revoked, backend dừng, offline và guest compact. |
| Bố cục | 1920 × 1080, 1600 × 900, 1366 × 768, 1280 × 720, 390 × 640 và 640 × 360. Nút gửi cuộn tới được, khung không tràn ngang. Xác minh thêm zoom Chrome 200%, có reflow về viewport CSS 640 × 360. |
| Tài nguyên UI | Lặp sáu chu kỳ đổi màn rồi gửi login. Ghi nhận một yêu cầu login, một refresh lúc bootstrap và 0 lần dựng Canvas, listener gameplay, request nhân vật và socket gameplay trên màn tài khoản. Console ghi các HTTP lỗi dự kiến, 0 lỗi bất ngờ. Phiên, schema thử, Chrome profile và tiến trình thử được dọn. |
| Compact PvP | 8 client × 60 giây, 25/25 cổng đạt. Full tick p95/p99 1,07/1,19 ms, 0 overrun trên 3.601 mẫu, checkpoint và cleanup đạt. |
| Build | Vite 8.3.8. Baseline HTML 1,15 kB (gzip 0,74), JS 54,00 kB (gzip 16,90). Sau thay đổi HTML 3,37 kB (1,49), CSS 6,13 kB (2,25), JS màn chính 27,72 kB (10,01) và gameplay tải động 44,65 kB (14,41). JS khi chỉ mở trang chính giảm 6,89 kB gzip so với entry cũ. Dependency giữ nguyên. |

Bằng chứng Chrome gồm 13 ảnh Welcome, Login, Register, sảnh, validation, các lỗi, màn nhỏ, zoom, offline và guest cùng JSON. Harness nhân vật xác minh renewal giữ UUID, final save, fresh JOIN và checkpoint PostgreSQL sau restart. Harness guest xác minh compact/legacy, di chuyển, combo, parry, Tam Kiếm Trận, respawn, offline và fallback server cũ. Probe responsiveness chạy hai lượt theo cấu hình mặc định. [Chrome UI](../../benchmarks/results/phase36a/browser/2026-12-05T15-46-03-597Z/results.json) · [Harness nhân vật](../../benchmarks/results/phase36a/character-harness/2026-12-05T15-46-29-380Z.json) · [Compact PvP](../../benchmarks/results/phase36a/compact-pvp/resume-normal-8-1.json) · [Hồi quy guest](../../benchmarks/results/phase36a/guest-acceptance/2026-12-05T15-51-45-718Z-OrouLm/) · [Responsiveness](../../benchmarks/results/phase36a/responsiveness-smoke/browser.json)

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/auth-ui-browser.mjs
node --env-file=.env.local scripts/benchmark/character-browser.mjs benchmarks/results/phase36a/character-harness --finalization --launcher
$env:GGD_BENCH_COUNTS = '8'
$env:GGD_BENCH_REPETITIONS = '1'
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase36a/compact-pvp finalization-ordinary
$env:VITE_WS_AUTH = 'false'
node scripts/benchmark/browser-acceptance.mjs --output benchmarks/results/phase36a/guest-acceptance
node scripts/benchmark/responsiveness.mjs --trials 2 --output benchmarks/results/phase36a/responsiveness-smoke
```

Các script chấp nhận đường dẫn Chrome qua `GGD_CHROME`. Dùng `TEST_DATABASE_URL` local tách khỏi `DATABASE_URL`. Mỗi harness trên dùng schema thử cô lập trong database test. [Hướng dẫn khởi động](../../README.md#chạy-trên-máy-local)

## Phạm vi nghiệm thu và bước kế tiếp

Phase 3.6A đạt kiểm tra local đối với luồng tài khoản, nền UI, offline, guest và hồi quy compact PvP đã đo. Trình đọc màn hình, nhóm người chơi thật, trình duyệt ngoài Chrome và môi trường HTTPS triển khai cần xác minh riêng. Nghiệm thu sức chứa tiếp tục dựa trên bằng chứng Phase 3.5D đã có.

Phase 3.6B tiếp nối sảnh bằng roster thuộc tài khoản, danh mục hệ phái/cảnh giới, form tạo nhân vật, lỗi quota và tên trùng, và thao tác chọn rõ ràng. Duy trì profile `development` và chỉ chuyển Character ID đã chọn sang biên admission ở Phase 3.6C. [Lộ trình](../ROADMAP.md) · [Truy vết FR/BR](REQUIREMENTS_TRACEABILITY.md)

## Tệp triển khai

Thêm `src/client/ui/`, `src/client/gameplay.ts`, `src/shared/authFields.ts`, `tests/auth-ui.test.ts` và `scripts/benchmark/auth-ui-browser.mjs`. Cập nhật entry HTML/TypeScript, vòng đời Input và offline, AuthClient, phần dùng chung của auth policy và hai harness Canvas để vào đúng tuyến. Tài liệu bổ sung hoặc cập nhật gồm hệ thống UI, README, kiến trúc, quyết định, giao thức mạng, tiến độ, lộ trình và ma trận FR/BR.


## Phase 3.6D

Form tài khoản dùng chung kiểm tra composition với form tạo nhân vật. Enter và submit khi IME đang ghép chữ không phát yêu cầu. Khi kết thúc yêu cầu trên cùng màn hình, focus về phần tử form nếu trước đó bị mất và điều khiển đã khả dụng. [Khả năng tiếp cận](UI_ACCESSIBILITY.md)
