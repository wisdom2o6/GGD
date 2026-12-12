# Phase 3.7C · Kiểm thử bảo mật và độ tin cậy tích hợp

**CONDITIONALLY ACCEPTED · 12/12/2026.** Fixture local đã qua smoke, Chrome/Edge, ma trận 18 lượt và soak 64 client trong 30 phút. Chuyển quyền persistent, kiểm TLS DB trên mạng riêng, policy staging và lưu audit tập trung còn mở.

## Cổng trước khi đo

| Cổng | Điều kiện đạt |
| --- | --- |
| Profile và dữ liệu | Runtime vượt guard quyền, đọc đủ sáu checksum, không có thông tin đăng nhập migrator trong backend. Mọi ghi kiểm thử dùng cluster disposable hoặc schema kiểm thử. |
| TLS cơ sở dữ liệu | Phiên runtime báo TLS từ `pg_stat_ssl`. Kết nối từ chối chứng chỉ thiếu trust và hostname sai. Bằng chứng loopback chỉ áp dụng cho fixture cục bộ. |
| HTTPS/WSS | Client xác minh chứng chỉ bằng trust fixture, dùng Origin HTTPS chính xác và nhận snapshot compact sau AUTH/JOIN/ACK. Cookie có Secure, HttpOnly, SameSite=Strict. Trang tĩnh có CSP chống nhúng, nosniff và no-referrer. |
| Rate limit | Nguồn vượt quota nhận 429 và Retry-After dương, các nguồn độc lập vẫn hoàn tất giao dịch hợp lệ. Hai phiên hợp lệ cùng peer còn dưới hạn peer đều làm mới được. |
| Logging | Event schema cố định, ID do server sinh, giới hạn 32 event mỗi cửa sổ giây, tối đa một batch đang ghi. Secret giả lập vắng trong output. Sink chậm hoặc lỗi không tạo thêm backlog. |
| Gameplay và persistence | Giữ nguyên cổng benchmark hiện hành gồm tick, snapshot, latency, bandwidth, queue, resource, finalization và shutdown. So tọa độ và phiên bản đã commit từ kết nối độc lập sau shutdown. |

Xem tải, thời lượng và kết quả từng lượt ở [báo cáo benchmark](../benchmarks/SECURITY_RELIABILITY.md).

## Baseline và ranh giới

Baseline 06/12/2026 chạy `db:health`, `db:migrate:status`, `typecheck`, `build`, `test` và `test:db` trước thay đổi. PostgreSQL 18.6, 7 bảng nghiệp vụ, 51 cột, sáu migration đã áp dụng, 0 pending, 178/178 test thường và 53/53 mục PostgreSQL/WebSocket. Git có thay đổi từ 3.6–3.7B ngay khi bắt đầu.

| Môi trường | Ranh giới |
| --- | --- |
| `ggd_dev` | Truy vấn catalog chỉ đọc. Kết nối runtime vẫn là owner `ggd_dev`, có CREATE trên database và public, sở hữu tám bảng, gồm ledger. Login `ggd_runtime` chưa tồn tại. Guard và biến migrator chưa cấu hình ở môi trường đang chạy. DBA cần hoàn tất 3.7B.1. |
| Fixture tự động | PostgreSQL 18.6 disposable, runtime `fixture_runtime`, owner chỉ dùng provision và migration. Backend dùng listener HTTP loopback. Vite preview kết thúc HTTPS/WSS và ghi đè ba forwarded headers từ socket thật. |
| Fixture browser | Chrome/Edge headless dùng profile tạm và pin SPKI. Vite dev hỗ trợ probe và proxy HTTPS/WSS, backend riêng chạy bằng runtime restricted trên TLS DB. Luồng fault cần sửa fixture dùng kết nối owner từ driver, tách khỏi môi trường của backend và browser. |
| Staging | **NOT RUN**. Các listener test bind loopback. Chưa có endpoint staging được chỉ định cho lần này. |

Fixture sinh chứng chỉ RSA self-signed thời hạn một ngày với SAN IP loopback. File chứng chỉ công khai dùng làm trust anchor cho Node và cho driver PostgreSQL. PostgreSQL chỉ chấp nhận `hostssl` bằng SCRAM trên cổng fixture. `pg_stat_ssl` cho thấy TLS 1.3 và `TLS_AES_256_GCM_SHA384`. Thiếu trust anchor và dùng hostname `localhost` không có trong SAN đều bị từ chối. Private key và datadir nằm dưới thư mục tạm của fixture. TLS ở mạng PostgreSQL tách biệt **NOT RUN**. Docker daemon không khả dụng khi kiểm tra.

Các phép thử fault dùng dữ liệu, kết nối và token được tạo cho lượt chạy. Báo cáo tách kiểm authenticated gameplay, test ở tầng DB và bằng chứng bằng trình duyệt. Phase 3.5 và 3.6 giữ phạm vi nghiệm thu riêng, bao gồm giới hạn checkpoint, retention và điều kiện trải nghiệm người dùng.

## Tái lập

```powershell
npm.cmd run db:health
npm.cmd run db:migrate:status
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
npm.cmd audit --json

$env:GGD_OPENSSL = 'D:/Wisdom/Git/usr/bin/openssl.exe'
$env:VITE_WS_AUTH = 'true'
$env:VITE_WS_URL = ''
npm.cmd run build
node scripts/benchmark/restricted-runtime.mjs benchmarks/results/phase37c/smoke-6 smoke
node scripts/benchmark/restricted-runtime.mjs benchmarks/results/phase37c/browser-1 browser
node scripts/benchmark/restricted-runtime.mjs benchmarks/results/phase37c/browser-2 browser edge-world
node scripts/benchmark/restricted-runtime.mjs benchmarks/results/phase37c/fault-1 fault
node scripts/benchmark/restricted-runtime.mjs benchmarks/results/phase37c/fault-2 fault saturation
node scripts/benchmark/restricted-runtime.mjs benchmarks/results/phase37c/fault-3 fault hash-staggered
node --env-file-if-exists=.env.local scripts/benchmark/security-evidence.mjs benchmarks/results/phase37c
```

Mỗi fixture tích hợp cần thư mục output mới. Bộ quét xuất số file và số match, giữ các giá trị so khớp trong bộ nhớ. Scan ảnh chỉ dò literal byte, chưa có OCR. Các lệnh ordinary và soak nằm tại [báo cáo benchmark](../benchmarks/SECURITY_RELIABILITY.md).

## Hồi quy sau thay đổi

**PASS.** Health, migration status, typecheck và Vite build exit 0. Có 180/180 test thường, gồm hai test logger mới, và 53/53 mục PostgreSQL/WebSocket. Bộ DB chạy nối tiếp, không skip. npm audit ngày 06/12/2026 báo 0 advisory. Hậu kiểm DB test có 0 schema fixture và pool đã đóng.

| Cổng | Hồi quy đã chạy |
| --- | --- |
| Auth/refresh | Chữ ký, issuer/audience, expiry/revoke, concurrent refresh, cookie cũ, race logout và hard lease. Test quota xác nhận rotation bị từ chối không ghi digest mới. |
| Admission/gameplay | AUTH/JOIN/ACK, ownership, callback cũ, controller trùng, pending/lease, legacy và compact, input sequence/action ID, HP/tọa độ/damage/cooldown phía server. |
| Persistence | Khóa hàng, CAS, autosave đang chạy đi trước final save, kết quả COMMIT chưa rõ, đọc recovery, graceful shutdown và SIGKILL rồi đọc checkpoint đã commit. Bổ sung assert event CAS conflict và COMMIT chưa rõ trong test hiện có. |
| Logging | Schema, UUID, volume, dữ liệu giả bị lọc, sink stalled/broken và deadline drain. |

Các ca ở bảng này dùng bộ test trực tiếp và schema cô lập. Bằng chứng trên HTTPS/WSS, role restricted và browser được ghi riêng. [Log hồi quy](../../benchmarks/results/phase37c/regression/)

## Browser

Chrome 158.0.8127.108 chạy 9 nhóm auth, 14 nhóm world, 2 nhóm capacity và 2 nhóm save-pending. Edge 158.0.4370.45 đạt 9 nhóm auth và hai nhóm ở mỗi ca capacity và save-pending. Kết quả `SERVER_FULL` đến từ backend tại 64 slot. `CHARACTER_SAVE_PENDING` đến từ khóa hàng và finalization thật. Fixture của ca pending dùng 2/2,5/0,3 giây. Ordinary và soak dùng chính sách phát triển 15/30/5 giây.

Lượt world đầu của Edge bị HTTP 409 khi dùng lại tên nhân vật của lượt Chrome trong cùng cluster. Sau khi runner đặt tên riêng theo lượt, Edge chạy lại ngày 12/12/2026 và đạt 14 nhóm world. Firefox, thao tác với screen reader và playtest thủ công **NOT RUN**. Kiểm keyboard và cây trợ năng CDP có bằng chứng riêng. Phase 3.6 giữ **CONDITIONALLY ACCEPTED**. [Log và ảnh lượt đầu](../../benchmarks/results/phase37c/browser-1/) · [Edge world chạy lại](../../benchmarks/results/phase37c/browser-2/)

## Cổng tích hợp và hậu kiểm

| Cổng | Kết quả |
| --- | --- |
| Runtime restricted và migration | **PASS** trong cluster fixture. Tách login runtime/migrator. Backend dùng runtime và đọc đủ 6 checksum khi không được cấp DSN migrator. Runtime không sở hữu bảng, quyền DDL/grant/SET ROLE/ghi ledger bị từ chối trong fixture. Register, login, refresh, catalog, HTTP roster/detail, AUTH/JOIN/ACK, resume, autosave, CAS cuối và recovery đã chạy. |
| Role persistent `ggd_dev` | **FAIL** cổng tách role. Catalog chỉ đọc tái xác nhận ngày 12/12 rằng kết nối còn dùng owner, chưa có role `ggd_runtime`, guard tắt và chưa cấu hình DSN migrator. Smoke với dữ liệu người dùng persistent theo nhánh đã tách role **NOT APPLICABLE** ở cấu hình hiện tại. |
| Edge và proxy | **PASS** HTTPS/WSS loopback. Origin chính xác, cookie Secure/HttpOnly/SameSite=Strict, frontend và API đúng tuyến. Preview trả CSP với `frame-ancestors 'none'`, nosniff, DENY và no-referrer. Backend startup từ chối cấu hình proxy thiếu proof. Backend trả 403 khi gọi trực tiếp thiếu proof. Các ca config/HTTP/WS hiện có xác minh peer, scheme và định dạng một địa chỉ. HSTS và policy tại hostname staging **NOT RUN**. |
| PostgreSQL TLS | **PASS** verify-full và hai ca từ chối trust/hostname ở loopback. PostgreSQL trên mạng riêng hoặc staging **NOT RUN**. |
| Công bằng theo peer và phiên | **PASS** trong cửa sổ thử trên hai địa chỉ socket của cùng máy. Nguồn chính có 121 request, gồm 32 thành công, 87 thiếu credential, một 429 quota session và một 429 quota peer. Retry-After lần lượt 60 và 59 giây. Hai người dùng dùng chung nguồn vẫn làm mới được khi peer còn ngân sách. Nguồn phụ thành công 2/2, gồm một lượt sau khi nguồn chính hết quota. Login p95 44,24 ms từ 3 mẫu và refresh p95 9,29 ms từ 122 mẫu, gồm cả phản hồi từ chối. |
| Chia sẻ tài nguyên khi overload | **FAIL** assertion chỉ chấp nhận `AUTH_HASH_BUSY` ở hai lượt burst. Cả DB và hash trả mã busy dưới tải cùng lúc. **PASS** workload riêng giãn login 3 ms, xác nhận trần Argon2id 2/8 và refresh/renewal hồi phục sau DB contention. Cách ly giữa máy vật lý và contention toàn cục chưa được chứng minh. |
| Mất phản hồi refresh và proxy | **PASS**. Bỏ đúng phản hồi refresh sau khi upstream đã trả HTTP 200. Cookie cũ nhận 401, login mới thành công. Cắt và khởi động lại proxy, cùng runtime UUID vào lại sau 42,22 ms. Browser cũng xác nhận renewal và resume qua ACK mới. |
| Idempotency và persistence | **PASS** theo fault scope. Graceful shutdown của smoke xác nhận 1/1 projection và đọc DB độc lập thấy CAS version 1. Soak khớp 64/64 checkpoint. Fault outage báo đủ 33 unresolved và giữ 64 checkpoint đã xác nhận trước đó. Ca SIGKILL và recovery từ checkpoint đã chạy trong regression PostgreSQL trực tiếp. |
| Logging và dữ liệu nhạy cảm | **PASS** schema, correlation ID và giới hạn sink. Smoke nhận 36 event, 6.214 byte và xác nhận request ID khớp 401. Collector worker ghi event COMMIT chưa rõ lúc outage. Quét năm file build và 156 artifact cho 0 literal/pattern match. `.env.local` ignored/untracked, mẫu env dùng placeholder. npm audit ngày 06/12 và 12/12/2026 đều báo 0 advisory. |
| Lưu audit bền vững | **NOT RUN**. Chưa có collector tập trung với chính sách retention và xác minh truy vấn lại. |

[Smoke hoàn tất](../../benchmarks/results/phase37c/smoke-6/results.json) · [Role và DB cleanup ngày 12/12](../../benchmarks/results/phase37c/regression/db-recheck-2026-12-12.json) · [Quét bí mật](../../benchmarks/results/phase37c/secret-summary.json) · [Benchmark và từng lần chạy lại](../benchmarks/SECURITY_RELIABILITY.md)

## Lượt lỗi và phạm vi nghiệm thu

- Smoke 1 dừng khi backend mới chưa sẵn sàng, sau đó sửa cách tạo Worker bằng file URL. Smoke 2 dừng do runner tham chiếu biến đường dẫn TLS ngoài phạm vi. Smoke 3 kết thúc giữa chừng và thiếu báo cáo cuối. Smoke 4 bị treo, đã dừng runner và PostgreSQL của riêng lượt đó. Smoke 5 qua các cổng HTTPS/WSS, quota và mất phản hồi, rồi hết deadline khi chờ đóng toàn bộ stdio. Smoke 6 chờ thông điệp shutdown có schema và kết quả độc lập từ PostgreSQL, hoàn tất.
- Lượt Edge world đầu và hai lượt saturation burst được giữ nguyên trong artifact. Kết quả chạy lại của Edge và phép đo login giãn lịch có đường dẫn riêng.
- Cụm đang chạy đã được dọn. DB test persistent còn 0 schema fixture và 0 kết nối từ pool hậu kiểm. Ba thư mục tạm thuộc lượt lỗi hoặc bị gián đoạn còn trên đĩa, với PostgreSQL đã dừng. Lệnh xóa đệ quy thư mục smoke 1 bị hệ thống duyệt lệnh chặn bởi policy.
- Truy vết đối chiếu danh mục trích từ Chương 2 trong repo. Tệp Word gốc **NOT RUN** vì bản nguồn không có trong checkout và tập đính kèm đã rà. FR08–FR10 giữ phạm vi một phần, FR18 thiếu RTT đầy đủ cho người chơi, BR58 chỉ trong retention, BR59 giới hạn ở state đang giữ và field đã commit, BR60 trong một tiến trình. Profile và grace vẫn provisional. [Truy vết FR/BR](../design/REQUIREMENTS_TRACEABILITY.md)

Phase 3.7D có thể dùng bộ bằng chứng fixture local. Điều kiện để chốt phạm vi rộng hơn gồm xác nhận DBA trên persistent, topology triển khai được duyệt, audit bền vững và các điều kiện sản phẩm/UX còn mở.

## Tệp thay đổi

- Runtime có logger và các hook HTTP, WebSocket, persistence và shutdown trong `src/server/securityEvents.ts`, `index.ts`, `GameServer.ts`, `auth/http.ts`, `auth/gameplay.ts` và `characters/persistence.ts`.
- Hồi quy logger ở `tests/security-events.test.ts`. Hai đường sự kiện persistence được kiểm cùng ca DB có sẵn trong `tests/database/gameplay-auth.test.ts`.
- Runner điều phối ở `scripts/benchmark/restricted-runtime.mjs`, proxy tại `security-proxy.mjs`, quét artifact bằng `security-evidence.mjs`. Các lượt dùng lại `authenticated-websocket.mjs`, `run.mjs`, `worker.mjs`, `LoadClient.mjs` và các runner browser auth/world/admission.
- Báo cáo tích hợp, log và benchmark nối với danh mục phát hiện, profile triển khai, DB privileges, test plan, threat model, protocol, kiến trúc và truy vết FR/BR. Sáu migration và danh mục học thuật qua đối chiếu Git.
