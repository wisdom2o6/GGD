# Nghiệm thu giao diện Phase 3.6D

Các cổng được xác định trước lần chạy nghiệm thu. Kết quả dùng PASS, FAIL, NOT RUN hoặc NOT APPLICABLE. Môi trường là Windows, HTTP và WebSocket loopback, với schema riêng trong PostgreSQL thử nghiệm.

| Cổng | Điều kiện |
| --- | --- |
| UI, bố cục và phản hồi | Các màn hình chính và lỗi có ảnh. Không tràn ngang ở các kích thước yêu cầu và 320 CSS px cho form/roster. |
| Bàn phím và focus | Tab đến được HUD, dialog giữ focus, đóng bằng Escape và khôi phục đúng điểm mở. Form chặn Enter đang composition. Mất focus/blur/hidden gửi hướng 0. |
| Tương phản và hỗ trợ | Lấy mẫu chữ thường ≥ 4,5:1 và viền điều khiển ≥ 3:1. Kiểm cây trợ năng theo màn hình. |
| Tài khoản, nhân vật và thế giới | Đăng ký, refresh, quota, cách ly, AUTH/JOIN/ACK, kết nối lại, hết retry, đăng xuất, offline và guest. |
| Vòng đời | 50 chu kỳ liên tiếp. Một Canvas/RAF/controller khi chơi, 0 Canvas/RAF/listener/socket/timer đã đo sau từng lần thoát. PostgreSQL xác nhận vị trí và cho phép fresh admission sau retention. |
| Hiệu năng frontend | Mỗi bundle gzip tăng ≤ 0,5 kB. Ba request ban đầu khác nhau cho roster, classes và realms. Trong mẫu gameplay 1920 × 1080 rảnh 2 giây, p95 RAF ≤ 25 ms, tối đa một long task và 0 lỗi console ngoài fault được chủ động kích hoạt. |
| Hồi quy backend | Typecheck/build, test thường và PostgreSQL, workload compact PvP 8 và 64 client × 60 giây qua cổng hiện có. |

## Đường cơ sở và kích thước frontend

Typecheck và build đạt. Test thường đạt 176/176 và PostgreSQL/WebSocket đạt 52/52 với Node 24.11.1, Windows build 26200 và PostgreSQL 18.6. Truy vấn chỉ đọc xác nhận `ggd_dev` có 7 bảng nghiệp vụ, 51 cột và 6 migration. Kích thước bên dưới do Vite 8.3.8 báo khi build. Thay đổi dùng DOM, CSS và TypeScript đã có trong dự án.

| Bundle gzip | Baseline | Phase 3.6D | Chênh lệch |
| --- | ---: | ---: | ---: |
| JavaScript ban đầu | 15,01 kB | 15,26 kB | +0,25 kB |
| Character UI tải động | 3,54 kB | 3,48 kB | −0,06 kB |
| Gameplay tải động | 14,89 kB | 14,92 kB | +0,03 kB |
| CSS | 3,31 kB | 3,33 kB | +0,02 kB |

Baseline Chrome chạy xong chín nhóm hành vi. Harness chấm FAIL vì gặp HTTP 502 cho request chi tiết nhân vật đang chạy khi bài thử chủ động tắt backend. Lượt sau chờ chi tiết tải xong trước khi dừng. Baseline chỉ có mẫu Resource Timing 6,2 ms cho module gameplay Vite dev, nên dữ liệu RAF và long task chỉ dùng để báo kết quả Phase 3.6D. Các số liệu Vite dev chịu ảnh hưởng cache và quá trình transform. [Baseline browser](../../benchmarks/results/phase36d/baseline-world/2026-12-05T19-48-33-631Z/results.json)

## Compact PvP 60 giây qua PostgreSQL

| Client | Cổng | Tick / snapshot mỗi giây | Tick p95/p99 | Gap nhận p95/p99/max | Overrun / healthy disconnect | Xác nhận PostgreSQL |
| ---: | ---: | --- | --- | --- | --- | --- |
| 8 | 25/25 | 60,01 / 20,00 | 1,09 / 1,24 ms | 62,94 / 63,73 / 64,97 ms | 0 / 0 | 8/8 checkpoint, 8/8 dirty projection |
| 64 | 26/26 | 60,01 / 20,00 | 6,25 / 6,75 ms | 64,92 / 67,21 / 69,63 ms | 0 / 0 | 64/64 checkpoint, 63/63 dirty projection |

Mỗi lượt có 3.601 mẫu tick. Hai lượt xác nhận tất cả checkpoint bằng kết nối độc lập và dọn socket, owner cùng timer sau shutdown. Shutdown lần lượt 48,25 và 56,92 ms. Workload 64 client có 63 projection bẩn cần ghi khi shutdown. [8 client](../../benchmarks/results/phase36d/compact-pvp/resume-normal-8-1.json) · [64 client](../../benchmarks/results/phase36d/compact-pvp/resume-normal-64-1.json)

## Rà soát nhìn và tương phản

Đối chiếu ảnh thật từ Phase 3.6A, B và C cho thấy bố cục tài khoản, roster, Canvas và dialog dùng chung hệ màu, panel và nút. Kiểm ảnh mới ở 320 CSS px cho thấy tài khoản dài xuống dòng. Một số chữ có dấu trong Georgia phải tìm font thay thế trên Windows. Kiểm cmap cục bộ cho thấy Times New Roman, vốn đã có trong chuỗi dự phòng, chứa đủ glyph của các tiêu đề mẫu. Phase 3.6D ưu tiên Times New Roman và giữ cả hai serif.

Phép tính độ chói sRGB cho mẫu token cho kết quả chữ thường trên panel 12,83:1, chữ phụ trên panel 7,59:1, chữ nút chính 9,24:1, lỗi 9,66:1 và trạng thái 9,20:1. Viền input 3,04:1 so với màu sáng nhất của panel và 3,52:1 so với nền field. Viền focus đạt 9,85:1 so với panel. Vùng Canvas thay đổi theo khung hình và nằm ngoài mẫu này. [Dữ liệu màu](../../benchmarks/results/phase36d/contrast.json)

## Hồi quy form và kết nối

- Bộ tài khoản Chrome kiểm validation và focus lỗi, hiện mật khẩu, đăng nhập bằng email, cookie HttpOnly Strict, refresh một lần sau reload, Retry-After 429, thu hồi phiên, logout chưa xác nhận khi mất backend, và offline. [9 nhóm và ảnh](../../benchmarks/results/phase36d/auth/2026-12-05T20-07-49-043Z/results.json)
- Bộ nhân vật Chrome kiểm ba preview từ catalog, UTF-8/NFC và composition, quota giữa các phiên, mất phản hồi sau khi tạo, đối soát chủ động, chi tiết theo UUID, BIGINT chính xác, tên render dưới dạng văn bản, cách ly qua đổi tài khoản, lỗi 404 và tải lại sau outage. [7 nhóm và ảnh](../../benchmarks/results/phase36d/character/2026-12-05T20-07-59-264Z/results.json)
- Các ca unit và PostgreSQL giữ bằng chứng cho timeout AUTH, đồng bộ sai, token hết hạn, capacity, save pending, xử lý callback muộn và chống cấp hai controller. Browser kiểm hủy khi phản hồi AUTH/JOIN/ACK đang giữ, chặn Enter World trùng, ngắt socket khi chơi, thu hồi phiên và retry tới giới hạn khi backend dừng. [Test thường](../../benchmarks/results/phase36d/final-test.log) · [Test DB](../../benchmarks/results/phase36d/final-test-db.log)
- Ca fault Chrome giữ phản hồi AUTH hoặc JOIN để cắt socket lúc giao diện còn chờ. Mỗi ca tạo đúng một socket tiếp theo, đi đủ AUTH/JOIN/ACK, chặn callback cũ và dọn sạch khi rời. Hết hạn phiên bằng timestamp PostgreSQL đưa UI đến Session Expired. Form Login xử lý backend dừng thật và phục hồi khi người dùng thử lại sau restart. [Fault JSON và ảnh](../../benchmarks/results/phase36d/faults/2026-12-05T20-23-21-233Z/results.json)

## Các lượt kiểm không đạt được giữ lại

- Browser baseline báo 502 tại request chi tiết đang chạy khi fixture dừng backend. Các lượt kế tiếp chờ chi tiết đã xác minh trước khi dừng dịch vụ.
- Lượt Chrome đầu dừng ở form tạo do harness chưa chọn Kiếm Tu. Lượt sau phát hiện Tab từ Canvas rơi ra khỏi ứng dụng trước HUD. Đổi thứ tự host và giữ ca hồi quy.
- Các lượt thử probe ban đầu đếm thiếu listener trên window. Fixture bổ sung wrapper cho window và EventTarget. Một lượt kiểm fresh đã đọc được autosave trước khi retention kết thúc, dẫn tới kỳ vọng fresh quá sớm. Fixture lấy mẫu checkpoint sau thời gian grace và tiếp tục kiểm UUID của lượt fresh.
- Lượt Edge đầu hết thời gian chờ frame sau resume. Chẩn đoán xác nhận socket vẫn nhận snapshot, UUID giữ nguyên và tab headless ở trạng thái ẩn. Fixture đưa tab ra trước khi lấy mẫu. Sau khi thêm click chuột, hai lỗi fixture khác xuất hiện khi harness gửi action quá sát nhau và khi lấy mẫu X giữa đòn lướt tới. Lượt chạy lại kiểm phi kiếm và chuột ở hai thời điểm, rồi chờ frame xác nhận đòn kết thúc trước khi đối chiếu vị trí. [Các lần thử](../../benchmarks/results/phase36d/)
- Edge đã hoàn tất luồng nhưng lần chấm đầu vẫn FAIL vì bảy thông báo mạng trong ca outage thiếu mã lỗi mà Chrome cung cấp. Lượt kiểm lại khoanh ca outage, xác minh không có request HTTP hoặc frame WebSocket trong bảy lần thử, và ghi riêng sự kiện mạng của fixture. [Lượt Edge trước khi đối soát log](../../benchmarks/results/phase36d/edge/2026-12-05T20-24-52-360Z/results.json)

## Kết quả cổng trên Chrome 158.0.8127.108

| Cổng | Trạng thái | Phạm vi đã chạy |
| --- | --- | --- |
| Luồng chức năng và nhất quán hình ảnh | PASS | 14 nhóm E2E trên ứng dụng với HTTP, WebSocket và PostgreSQL thật, thêm 9 nhóm tài khoản và 7 nhóm nhân vật. Đối chiếu ảnh ba phase trước với ảnh mới. |
| Responsive | PASS | Canvas và trình đơn ở 1920×1080, 1600×900, 1440×900, 1366×768, 1280×720, 1024×768 và 640×360. Zoom thật 100/125/150/200%. Form và roster 0–3 nhân vật ở 320 CSS px, gồm tên tiếng Việt và tài khoản dài. |
| Bàn phím và focus | PASS | Tab đến HUD, Enter mở dialog, Escape về nút mở hoặc Canvas, IME phát sự kiện composition qua CDP, blur/hidden và focus HUD xóa chuyển động. Probe kiểm input hướng 0 khi mở trình đơn và bỏ repeat cũ. |
| Cây trợ năng và tương phản mẫu | PASS | Tên/role cho Welcome, Register, Login, tạo/chọn nhân vật, World Loading, HUD, Menu, Reconnect và Session Expired. Đạt các cặp token đã lấy mẫu. |
| Trình đọc màn hình, tương phản toàn bộ và bộ gõ OS | NOT RUN | Có Narrator trên Windows. Chưa có lượt thao tác hoặc xác minh nội dung đọc trong phiên kiểm này. Chưa chạy trình quản lý mật khẩu của bên thứ ba. |
| An toàn xác thực và quyền sở hữu | PASS | Form, refresh cookie, token chỉ trong bộ nhớ, logout revocation trong PostgreSQL và account switching. Kiểm bảo vệ trước AUTH/ACK, không tái gửi mutation chưa rõ kết quả. |
| Admission và reconnect | PASS | Hủy ở AUTH/JOIN/ACK, partial failures, rớt kết nối khi chơi, resume cùng UUID/HP/vị trí, conflict, fresh sau retention, rời và logout lúc reconnect, thu hồi phiên, retry exhaustion. |
| Các fault browser chưa chứng minh riêng | NOT RUN | Server full và save pending do backend phát sinh trong browser. Có kết quả ở lớp Node/WebSocket và PostgreSQL cho các hợp đồng tương ứng. |
| Tài nguyên | PASS | 50/50 vòng resume liên tiếp. Khi chơi có 1 Canvas, 1 RAF, 8 listener Input, 1 handler Escape và 1 socket. Khi thoát, mọi probe trên và timer reconnect về 0. Đọc checkpoint qua kết nối PostgreSQL riêng và kiểm lượt fresh sau grace. |
| Offline và guest | PASS | Offline chạy khi backend đã tắt, 0 request API và 0 socket. Guest chạy snapshot compact và phát input với backend dev riêng. |
| Hiệu năng frontend | PASS | 119 khoảng RAF trong 2 giây ở 1920×1080, p50 16,7 ms, p95 17,1 ms, 0 long task. Ba request roster/catalog khác nhau và 0 lỗi console ngoài fault đã khai báo. Module gameplay Vite dev 7,0 ms, so với 6,2 ms baseline một mẫu. |
| Backend | PASS | Typecheck, Vite build, 176/176 test thường, 52/52 PostgreSQL/WebSocket, 25/25 cổng 8 client và 26/26 cổng 64 client. |
| Mobile combat | NOT APPLICABLE | Các kích thước hẹp áp dụng cho DOM và viewport trò chơi. Touch combat nằm ngoài phạm vi. |

[JSON và 20 ảnh E2E Chrome](../../benchmarks/results/phase36d/chrome/2026-12-05T20-25-51-867Z/results.json) · [Form hẹp](../../benchmarks/results/phase36d/chrome/2026-12-05T20-25-51-867Z/register-320.png) · [Trình đơn 200%](../../benchmarks/results/phase36d/chrome/2026-12-05T20-25-51-867Z/menu-zoom.png) · [Reconnect](../../benchmarks/results/phase36d/chrome/2026-12-05T20-25-51-867Z/reconnecting.png)

## Trình duyệt và kết luận

| Trình duyệt | Trạng thái | Bằng chứng |
| --- | --- | --- |
| Chrome 158.0.8127.108 | PASS | 14 nhóm E2E headless, 50 vòng lifecycle, 20 ảnh và 0 lỗi console ngoài fixture. |
| Edge 158.0.4370.45 | PASS | 13 nhóm E2E headless, 20 ảnh, zoom 100/125/150/200% và 0 lỗi console ngoài 7 sự kiện mạng trong ca backend tắt. Kiểm Canvas, bàn phím, chuột, login/refresh, tạo/chọn nhân vật, admission, reconnect, logout, offline và guest. |
| Firefox | NOT RUN | Không tìm thấy bản cài đặt ở đường dẫn chuẩn hoặc App Paths trên máy Windows này. |
| Safari | NOT APPLICABLE | Không có môi trường Safari trong lượt kiểm local. |

Mẫu Edge ở 1920×1080 có 119 khoảng RAF, p50 16,7 ms, p95 16,8 ms và 0 long task. Resource Timing ghi 6,5 ms cho module gameplay Vite dev. Đây là mẫu render ở trạng thái rảnh và không thay thế benchmark tick máy chủ. Xác nhận sau lượt cuối còn 0 schema thử theo các mẫu tên fixture của phase. [JSON và ảnh Edge](../../benchmarks/results/phase36d/edge/2026-12-05T20-26-57-168Z/results.json)

**CONDITIONALLY ACCEPTED.** Chrome và Edge đạt trong phạm vi headless trên Windows loopback. Cổng còn mở gồm Firefox, trình đọc màn hình thực tế, tương phản trên toàn bộ trạng thái, kiểm thủ công với người chơi và hai lỗi admission chưa tái hiện ở browser. [Tổng hợp nghiệm thu](../PHASE_3_6_ACCEPTANCE.md)

## Chạy lại trên Windows

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/world-ui-browser.mjs benchmarks/results/phase36d/chrome --acceptance --stress
$env:GGD_UI_BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
node --env-file=.env.local scripts/benchmark/world-ui-browser.mjs benchmarks/results/phase36d/edge --acceptance
Remove-Item Env:GGD_UI_BROWSER
node --env-file=.env.local scripts/benchmark/auth-ui-browser.mjs benchmarks/results/phase36d/auth
node --env-file=.env.local scripts/benchmark/character-ui-browser.mjs benchmarks/results/phase36d/character
node --env-file=.env.local scripts/benchmark/world-ui-browser.mjs benchmarks/results/phase36d/faults --faults-only
$env:GGD_BENCH_COUNTS = '8,64'
$env:GGD_BENCH_REPETITIONS = '1'
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase36d/compact-pvp finalization-ordinary
```

Các ca ghi dữ liệu dùng schema riêng trong `ggd_test`. Fixture browser dùng token 30 giây để quan sát renewal, retention 15/30/5 giây và rút backoff xuống 45 ms riêng cho ca backend dừng thật. Các lượt chạy theo thứ tự nối tiếp để hạn chế tranh chấp tài nguyên.
