# Hardening GGD Phase 3.7B

## Ma trận ưu tiên

| Phát hiện | Thay đổi và bất biến | Tương thích, phép kiểm và điều kiện còn lại |
| --- | --- | --- |
| GGD-SEC-02 | Runtime và migrator dùng hai role. Runtime chỉ đọc checksum startup và thực hiện SQL ứng dụng. | Dùng fixture PostgreSQL riêng để kiểm quyền, health, migrate/status, auth, character và persistence. Chuyển `ggd_dev` cần thao tác quản trị riêng. |
| GGD-SEC-01 | Hai loại conflict dùng cùng code và phản hồi chung ở UI. Ràng buộc unique tiếp tục nguyên tử. | Giữ 201/409. Phân biệt được thành công và conflict, timing chưa đo. |
| GGD-SEC-03/04 | Proxy opt-in có peer cụ thể, proof riêng, một IP và scheme đúng. DB ngoài loopback cần TLS xác minh. | Local mặc định vẫn lấy peer. Kiểm proxy và WSS loopback. Rule edge cần áp dụng riêng khi triển khai. |
| GGD-SEC-05 | Quota phiên chỉ tính khi cookie hợp lệ và rollback rotation khi bị giới hạn. Hạn peer giữ nguyên. | Kiểm rotation, Retry-After, expiry và cleanup. Các cap WS hiện hành được giữ cho bộ hồi quy. |
| GGD-SEC-08 | Mẫu `.env.example` với placeholder rõ ràng. | Verify local ignore/untracked và scan build đã redaction. |
| GGD-SEC-06/07/09 | Giữ giả định sản phẩm và kiến trúc đã ghi trong audit. | BR58 giới hạn theo retention và dữ liệu đã commit. |

## Đường cơ sở và hồi quy

PostgreSQL 18.6, 7 bảng nghiệp vụ, 51 cột, 6 migration đã áp dụng. Baseline typecheck/build, 176/176 test thường và 52/52 mục PostgreSQL/WebSocket đạt. Sau hardening, typecheck/build, 178/178 test thường và 53/53 mục PostgreSQL/WebSocket đạt. Giữ timeout/lease, tick/snapshot/input, giới hạn transport và persistence. Không thay đổi sáu migration hoặc tham số combat.

Fixture PostgreSQL 18.6 dùng cluster riêng. Role runtime chạy toàn bộ luồng đăng ký, đăng nhập, refresh, catalog, tạo/chọn nhân vật, AUTH/JOIN/ACK, revoke, CAS và truy vấn recovery. Shutdown xác nhận 1/1 projection bẩn và checkpoint quan sát độc lập có version 1. Runtime bị từ chối CREATE/ALTER, TRUNCATE, ghi ledger và SET ROLE sang owner. CLI dùng migrator cho DDL, role runtime đọc ledger khi startup/status. Lượt đầu dừng ở thiết lập mode của client benchmark, và lượt chạy lại dùng mode server `PVE`. `ggd_dev` vẫn chờ chuyển credential. [Quyền DB](DATABASE_PRIVILEGES.md) · [Kết quả role](../../benchmarks/results/phase37b/restricted-final/results.json)

Đăng ký giữ tính nguyên tử và mã phản hồi chung cho xung đột username/email. UI đổi sang thông báo đăng ký chung và gợi ý thử đăng nhập khi đã có tài khoản. Thành công 201 so với 409 vẫn cho biết có xung đột. Timing chưa được đo, triệt tiêu khác biệt cần quyết định luồng sản phẩm.

Giới hạn refresh vẫn là 120 request/peer và 30 lượt/session mỗi phút theo cấu hình mặc định. Kiểm với cap fixture 1/session xác nhận credential cũ nhận 401, refresh đúng credential sau khi hết quota nhận 429 với Retry-After, không cấp cookie và digest DB giữ nguyên. Đây là regression transaction. Các ca WS hiện có kiểm nhiều pha gác AUTH/JOIN/ACK, duplicate controller, lease/expiry, revocation trong DB contention, giới hạn job/slot và dọn transport. Chưa có phép đo fairness khi nhiều nguồn cùng đi qua proxy triển khai.

## Compact PvP qua PostgreSQL

| Client trong 60 giây | Cổng | Tick / snapshot Hz | Tick p95 / p99 | Gap nhận p95 / p99 / max | Overrun / mất kết nối bất ngờ | Checkpoint / ghi cuối |
| ---: | ---: | --- | --- | --- | --- | --- |
| 8 | 25/25 | 59,99 / 20,00 | 1,09 / 1,23 ms | 62,81 / 63,85 / 64,95 ms | 0 / 0 | 8/8 · 8/8 |
| 64 | 26/26 | 60,00 / 20,00 | 6,32 / 6,85 ms | 63,97 / 67,28 / 70,14 ms | 0 / 0 | 64/64 · 64/64 |

AUTH / JOIN / initial sync p95 tương ứng 36,70 / 12,78 / 59,69 ms (8 client) và 2,20 / 3,52 / 60,42 ms (64 client). Đây là phép đo từng lượt, có lịch warm-up và một lượt mỗi mức tải. Các vòng dọn socket, owner, DB và shutdown đạt, thời gian shutdown 56,22 và 56,69 ms. Workload ordinary 64 có p95 tác vụ DB liên quan xác thực 6,62 ms. [Kết quả 8](../../benchmarks/results/phase37b/compact-pvp/resume-normal-8-1.json) · [Kết quả 64](../../benchmarks/results/phase37b/compact-pvp/resume-normal-64-1.json)

Trong lượt rotation riêng với 8 client guest PVE, cả 20 lượt refresh hợp lệ đổi cookie và trả HTTP 200. p95 handler là 6,30 ms, p95 tác vụ DB liên quan auth là 5,92 ms. Không có tick overrun hoặc mất kết nối bất ngờ, cleanup đạt. Lượt này đo refresh hợp lệ đồng thời với simulation, không phải workload abuse. [Rotation](../../benchmarks/results/phase37b/rotation/rotation-8.json)

Lượt saturation riêng dùng cổng hiện có của benchmark: các lượt login đều phải bị từ chối an toàn, có phản hồi bận và cleanup đạt. Kết quả 10 phản hồi 401, 12 DB_BUSY và 2 AUTH_HASH_BUSY. Hash đạt đỉnh hai tác vụ và tám lượt chờ rồi về 0. Tám client guest khỏe tiếp tục chạy với 0 tick overrun và 0 disconnect bất ngờ. p95 tác vụ DB liên quan auth là 45,80 ms. Kết quả dùng loopback và workload bounded đã có sẵn. [Saturation](../../benchmarks/results/phase37b/auth-saturation/saturation-8.json)

## Dependency, bí mật và tài liệu

`npm.cmd audit --json` trả 0 advisory ngày 06/12/2026. Package manifest và lockfile không đổi. Template là placeholder, `.env.local` vẫn ignore/untracked, không thấy giá trị credential hiện hành xuất hiện nguyên văn trong 5 file build và tập bằng chứng đã scan. Scan PNG theo byte không thay thế đọc trực quan mọi ảnh. [Kết quả npm](../../benchmarks/results/phase37b/npm-audit.json) · [Đếm kết quả scan](../../benchmarks/results/phase37b/secret-regression.json)

Tệp chính gồm `.env.example`, `scripts/db/grant-runtime.sql`, proxy/DB/startup/refresh trong `src/server`, feedback đăng ký trong `src/client/ui`, regression auth và các fixture trong `scripts/benchmark`. Cập nhật README, kiến trúc, giao thức, quyết định, tiến độ, lộ trình, bốn tài liệu audit và FR/BR. [Truy vết](../design/REQUIREMENTS_TRACEABILITY.md) · [Profile triển khai](DEPLOYMENT_SECURITY_PROFILE.md)

## Browser local

| Browser | Kết quả |
| --- | --- |
| Chrome 158.0.8127.108 · HTTPS/WSS | 14 nhóm đạt, gồm proxy có proof, cookie Secure/HttpOnly/Strict và WSS thật. Có bằng chứng luồng đăng ký, refresh, chọn/tạo nhân vật, AUTH/JOIN/ACK, Canvas/chuột/phím, renewal, reconnect, roster, revoke, offline và guest. |
| Chrome 158.0.8127.108 · HTTP | Bộ tài khoản chạy thông báo conflict chung, xác minh đăng nhập, cookie dev và hồi phục. |
| Edge 158.0.4370.45 · HTTP | 13 nhóm đạt với cùng chức năng người chơi, gồm zoom và tình huống retry. |
| Firefox / trình đọc màn hình / người chơi | Chưa chạy. Trạng thái nghiệm thu UI Phase 3.6 vẫn có điều kiện. |

Chrome dùng pin SPKI của chứng chỉ fixture sống ngắn. Không ghi credentials vào JSON/ảnh. [Chrome HTTPS/WSS](../../benchmarks/results/phase37b/chrome-https/2026-12-05T21-32-25-364Z/results.json) · [Chrome HTTP auth](../../benchmarks/results/phase37b/chrome-http-auth/2026-12-05T21-34-24-814Z/results.json) · [Edge HTTP](../../benchmarks/results/phase37b/edge-http/2026-12-05T21-33-24-250Z/results.json)

Chrome nhận `SERVER_FULL` thật khi 64 client hợp lệ chiếm dung lượng của backend fixture. UI báo máy chủ đầy, hủy retry về roster và không giữ socket chơi hoặc Canvas. Lượt ghép capacity và persistence trước đó đã đạt nhánh capacity và dừng khi fixture chưa sẵn sàng cho nhánh chi tiết nhân vật. Hai nhánh chạy lại bằng schema và phiên browser riêng. [Capacity thật](../../benchmarks/results/phase37b/admission-capacity/2026-12-05T21-36-30-454Z/results.json)

Chrome nhận `CHARACTER_SAVE_PENDING` thật khi owner cũ đang final save sau expiry và PostgreSQL giữ khóa trên đúng hàng nhân vật fixture. Sau khi nhả khóa, browser tự thử lại qua `NetworkClient`, nhận fresh admission với UUID mới và dùng checkpoint quan sát độc lập. Fixture xác minh chi tiết nhân vật trước khi khóa hàng vì đọc chi tiết cũng dùng khóa SHARE. Profile fixture dùng 2/2,5/0,3 giây, còn mặc định development vẫn 15/30/5 giây. Probe ghi nhận Canvas/socket về 0 sau khi rời. [Save pending thật](../../benchmarks/results/phase37b/admission-pending/2026-12-05T21-36-48-627Z/results.json)

## Phân loại Phase 3.7B

**CONDITIONALLY ACCEPTED cho hardening Windows loopback.** Role hẹp đã chứng minh ở PostgreSQL disposable. DBA cần chuyển credential persistent `ggd_dev` nếu muốn bật guard ở môi trường đó. 3.7C nên đánh giá proxy/TLS tại topology dự kiến, khả năng chịu tải theo nguồn đã được duyệt, vận hành role hẹp, rate-limit fairness, log bảo mật và retry/expiry qua các lớp ghép. Các quyết định sản phẩm gồm registration enumeration còn dư, retention/profile và mức hỗ trợ UI. Chưa chuyển pha tự động.

## Lệnh tái lập

```powershell
npm.cmd run db:health
npm.cmd run db:migrate:status
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node scripts/benchmark/restricted-runtime.mjs benchmarks/results/phase37b/restricted-rerun
$env:GGD_BENCH_COUNTS = '8,64'
$env:GGD_BENCH_REPETITIONS = '1'
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase37b/compact-pvp finalization-ordinary
node --env-file=.env.local scripts/benchmark/world-ui-browser.mjs benchmarks/results/phase37b/chrome-https --acceptance --https
$env:GGD_UI_BROWSER = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
node --env-file=.env.local scripts/benchmark/world-ui-browser.mjs benchmarks/results/phase37b/edge-http --acceptance
Remove-Item Env:GGD_UI_BROWSER
node --env-file=.env.local scripts/benchmark/auth-ui-browser.mjs benchmarks/results/phase37b/chrome-http-auth
node --env-file=.env.local scripts/benchmark/admission-error-browser.mjs benchmarks/results/phase37b/admission-capacity
node --env-file=.env.local scripts/benchmark/admission-error-browser.mjs benchmarks/results/phase37b/admission-pending --pending
npm.cmd run benchmark:auth -- benchmarks/results/phase37b/rotation rotation 8
npm.cmd run benchmark:auth -- benchmarks/results/phase37b/auth-saturation saturation 8
npm.cmd audit --json
```

## Đối chiếu Phase 3.7C

Kết quả ở tài liệu này là mốc 3.7B. Đợt 3.7C dùng role restricted và PostgreSQL TLS trong cluster disposable, giữ lịch sử benchmark và ghi riêng trạng thái 3.7B.1 trên `ggd_dev`. [Kết quả tích hợp](INTEGRATED_SECURITY_TESTING.md)
