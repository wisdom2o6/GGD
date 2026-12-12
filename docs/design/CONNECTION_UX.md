# Kết nối và trình đơn trong thế giới Phase 3.6C

## Mất kết nối và trở lại

```mermaid
stateDiagram-v2
    IN_WORLD --> RECONNECTING: Socket đóng và còn lượt thử
    RECONNECTING --> IN_WORLD: WELCOME fresh hoặc resumed và ACK khớp
    RECONNECTING --> WORLD_FAILED: Hết lượt hoặc lỗi giao thức
    IN_WORLD --> SESSION_EXPIRED: Phiên bị thu hồi hoặc hết hạn
    RECONNECTING --> SESSION_EXPIRED: Xác thực bị từ chối
    WORLD_FAILED --> CHARACTER_LOADING: Về danh sách
    RECONNECTING --> CHARACTER_LOADING: Chủ động rời
    IN_WORLD --> CHARACTER_LOADING: Chủ động rời
```

NetworkClient có một timer retry cho mỗi vòng đời. Sáu lượt thử với backoff và jitter hiện có. Nhóm 1013 và server đầy giữ khoảng chờ tối thiểu hiện hành. Khi HTTP refresh trước kết nối cung cấp Retry-After, client chờ đến hạn đó nếu dài hơn backoff. UI lấy mốc thật và thời gian chờ từ callback. Tại trình duyệt, lỗi upgrade HTTP có thể chỉ được báo là socket mất kết nối. Khi nhận lỗi có mã, UI dùng văn bản tiếng Việt cho server đầy, controller trùng, ownership, DB hoặc auth bận, lưu đang xử lý, timeout và đồng bộ sai. Mã chưa biết dùng thông báo chung. AUTH_TIMEOUT của server kết thúc lượt vào và giữ phiên HTTP. AUTH_EXPIRED, AUTH_REVOKED và quyền xác thực terminal quay về màn đăng nhập.

Overlay nêu rằng **nhân vật có thể còn trong thế giới và vẫn nhận sát thương**. UI không suy ra countdown retention. `WELCOME.admission=resumed` dùng cùng UUID và trạng thái hiện tại theo server. `fresh` dùng thực thể mới và checkpoint đã commit. Cả hai bắt đầu với snapshot và ACK mới. Auth renewal tiếp tục dùng cùng AuthClient và socket. Retention và policy đòn đánh giữ ý nghĩa hiện tại. BR58 có bằng chứng trong cửa sổ retention đã xác minh ở Phase 3.5. [Chính sách retention](CHARACTER_RESUME.md) · [Finalization](CHARACTER_FINALIZATION.md)

Profile phát triển hiện dùng grace 15 giây, hard cap 30 giây và combat quiet 5 giây. Chỉ sát thương dương được server xác nhận mới kéo dài retention. Rebind thất bại giữ deadline cũ, và controller đã resume phải hoạt động liên tục đủ grace mới có thể bắt đầu lượt retention mới. Chrome dùng grace fixture ngắn để kiểm tra cả resume lẫn fresh trong cùng lượt.

## Trình đơn Escape

Menu dùng dialog gốc của trình duyệt. Escape hoặc nút **Trình đơn** mở menu. Khi tiếp tục, focus chuyển về Canvas và người chơi phải bấm phím điều khiển mới. Menu xóa phím đang giữ, thao tác chưa gửi và phát di chuyển trung tính qua cùng đường gửi input. Nếu lượt gửi khẩn bị giới hạn, nhịp 30 Hz gửi giá trị trung tính kế tiếp. Các thao tác server đã nhận tiếp tục theo luật authoritative. Renderer, xử lý socket và gia hạn phiên vẫn chạy. Khi socket mất kết nối, menu nhường chỗ cho overlay. Nội dung điều khiển lấy từ đúng các hành động online hiện có.

```mermaid
sequenceDiagram
    participant U as Người chơi
    participant C as Application và WorldFlow
    participant W as Runtime và WebSocket
    participant A as Auth API
    U->>C: Về danh sách hoặc Đăng xuất
    C->>W: Hủy lượt, khóa input và đóng socket
    W-->>C: Dọn RAF, listener, timer và Canvas
    alt Về danh sách
        C->>A: Đọc roster bằng phiên hiện tại
        C-->>U: Chọn nhân vật
    else Đăng xuất
        C->>A: POST logout
        A-->>C: 204 hoặc kết quả chưa xác nhận
        C-->>U: Welcome kèm trạng thái tương ứng
    end
```

Rời hoặc logout vẫn qua đường disconnect và chính sách retention của máy chủ. UI không xác nhận cuối save dựa trên socket close. Tài khoản có thể còn controller, entity retained hoặc persistence owner. Cùng Character ID có thể được resume theo quyền phía server. JOIN khác nhân vật khi còn bị giữ nhận lỗi server hiện hành. [Hành vi giao thức](../NETWORK_PROTOCOL.md)

## Bằng chứng local

| Kiểm tra | Kết quả |
| --- | --- |
| Đường cơ sở Phase 3.6B | Typecheck và build đạt, 162/162 test thường và 52/52 PostgreSQL/WebSocket |
| Hồi quy Phase 3.6C | Typecheck và Vite build đạt, 176/176 test thường gồm 14 ca mới và 52/52 PostgreSQL/WebSocket |
| Chrome qua CDP | Chrome 158.0.8127.108, 9 nhóm kịch bản, 12 ảnh. Có 0 lỗi console bất ngờ. Lỗi dự kiến gồm 401 bootstrap và 7 lần loopback từ chối kết nối khi backend tắt. |
| Lifecycle | Trong thế giới có 1 Canvas, 1 RAF chờ, 2 listener phím thuộc Input và 1 socket mở. Sau khi rời hoặc hết lượt retry, 5 số đếm Canvas, RAF, listener phím, socket đang mở/kết nối và timer retry đều về 0. |
| UX | Escape, focus về Canvas, neutral input và bỏ key repeat. Kiểm 1920 × 1080, 1600 × 900, 1366 × 768, 1280 × 720 và 640 × 360. Kiểm thêm zoom Chrome 200% cho dialog. |
| Bundle gzip | JS đầu 12,64 → 15,01 kB. Gameplay 13,79 → 14,89 kB. CSS 2,97 → 3,31 kB. Chunk nhân vật 3,54 kB. Không thêm dependency. |
| Tải động | Resource `gameplay.ts` bằng Vite dev trong lượt Chrome là 6,1 ms và 22.176 byte truyền nhận. Số đo áp dụng cho tài nguyên module trên loopback trong lần chạy có instrumentation. |

Chrome đi qua luồng người chơi thật, kiểm cancel tại AUTH, JOIN và trước ACK, cũng như thu hồi phiên trước JOIN và khi đã vào thế giới. Kịch bản hết lượt dùng backend dừng thật và rút các khoảng backoff xuống 45 ms trong fixture. Số lần thử là một lần đầu cộng sáu lần retry. Bài test Node kiểm timer, Retry-After, token đến muộn và callback từ transport cũ. Same-entity resume được xác minh với cùng UUID, X và HP ở Chrome và theo các kịch bản retention trong bộ PostgreSQL. [Kết quả Chrome và ảnh](../../benchmarks/results/phase36c/browser/2026-12-05T19-37-07-051Z/results.json)

Hồi quy Chrome giữ đủ 7 nhóm nhân vật và 9 nhóm tài khoản. Harness phát triển kiểm renewal, autosave, final save, shutdown và nạp lại checkpoint qua restart. PostgreSQL 18.6 có 7 bảng nghiệp vụ, 51 cột và 6 migration. Kiểm tra cuối ghi nhận 0 schema thử còn lại. [Nhân vật](../../benchmarks/results/phase36c/character-regression/2026-12-05T19-37-52-403Z/results.json) · [Tài khoản](../../benchmarks/results/phase36c/auth-regression/2026-12-05T19-38-03-393Z/results.json) · [Harness phát triển](../../benchmarks/results/phase36c/character-harness/2026-12-05T19-38-13-708Z.json)

Hai lượt benchmark compact PvP `finalization-ordinary` chạy nối tiếp 60 giây mỗi lượt.

| Client | Cổng | Tick / snapshot Hz | Full tick p95 / p99 ms | Gap p99 ms | AUTH / JOIN / đồng bộ p95 ms | Overrun / ngắt ngoài ý muốn | Final save |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 8 | 25/25 | 60,01 / 20,00 | 1,16 / 1,29 | 64,23 | 38,70 / 13,46 / 53,76 | 0 / 0 | 8/8 xác nhận, 45,42 ms shutdown |
| 64 | 26/26 | 60,01 / 20,00 | 6,51 / 7,03 | 67,58 | 2,03 / 4,12 / 59,23 | 0 / 0 | 64/64 xác nhận, 50,81 ms shutdown |

Mỗi lượt có 3.601 mẫu tick, kiểm checkpoint bằng kết nối PostgreSQL riêng và dọn hết socket, owner cùng timer server sau shutdown. Benchmark ordinary kiểm tải liên tục. Các ca resume và renewal nêu trên dùng Chrome và bộ integration. [Kết quả 8 client](../../benchmarks/results/phase36c/compact-pvp/resume-normal-8-1.json) · [Kết quả 64 client](../../benchmarks/results/phase36c/compact-pvp/resume-normal-64-1.json)

## Lệnh xác minh

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/world-ui-browser.mjs
node --env-file=.env.local scripts/benchmark/character-ui-browser.mjs benchmarks/results/phase36c/character-regression
node --env-file=.env.local scripts/benchmark/auth-ui-browser.mjs benchmarks/results/phase36c/auth-regression
node --env-file=.env.local scripts/benchmark/character-browser.mjs benchmarks/results/phase36c/character-harness --finalization --launcher
$env:GGD_BENCH_COUNTS = '8,64'
$env:GGD_BENCH_REPETITIONS = '1'
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase36c/compact-pvp finalization-ordinary
```


## Phase 3.6D

Tab nối Canvas với nút trình đơn. Escape đóng menu về nút mở hoặc Canvas theo điểm bắt đầu. Focus DOM, blur và tab ẩn xóa input giữ cũng như hàng đợi action. [Bằng chứng Phase 3.6D](../benchmarks/UI_ACCEPTANCE.md)
