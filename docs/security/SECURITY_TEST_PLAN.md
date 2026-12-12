# Kế hoạch xác minh bảo mật GGD

Chạy trên loopback với schema riêng trong `ggd_test`. Giữ `ggd_dev` cho health, status và truy vấn catalog chỉ đọc. Chạy bộ timing-sensitive nối tiếp. Báo mức độ bằng chứng theo source, kiểm functional, tích hợp PostgreSQL/WebSocket thật, browser UI fixture hoặc môi trường triển khai. [Báo cáo Phase 3.7A](SECURITY_AUDIT.md)

## Bằng chứng đã có trong Phase 3.7A

| Biên | Ca phòng vệ và kết quả | Nguồn |
| --- | --- | --- |
| Định danh/JWT/password | PASS. Salt độc lập, Unicode, claim/alg/chữ ký/thời gian, chức năng verify, queue đầy/abort waiter. Dummy path đã rà source. Timing side-channel NOT RUN. | [Auth unit](../../tests/auth.test.ts) |
| Auth HTTP/phiên | PASS. Request schema/body/Origin, 401/403/409/429 theo contract, generic login response, rotate cạnh tranh và từ chối digest cũ, expiry chờ lock, revoke, DB shutdown, timeout/abort. HTTP parser được rà tĩnh về max header. Header/parser/fairness sau proxy NOT RUN. | [HTTP DB](../../tests/database/authentication.test.ts) |
| Sở hữu Character | PASS. Catalog bảo vệ, non-owner detail, field authoritative, stats toàn vẹn, quota theo giao dịch và rate limit. Cross-account JOIN/rebind và ràng buộc map/ID trong bộ DB. | [Character API](../../tests/database/characters.test.ts) · [WS DB](../../tests/database/gameplay-auth.test.ts) |
| Session/controller WS | PASS. Origin/route/subprotocol, ACK bắt buộc, token/lease, renew cùng phiên, stale completion, concurrent controller, logout/revoke/deactivation và DB chậm. Auth legacy và compact đi qua contract riêng. | [WS DB](../../tests/database/gameplay-auth.test.ts) · [World network](../../tests/world-network.test.mjs) |
| Authoritative input và tài nguyên | PASS. Giá trị sai kiểu hoặc ngoài khoảng bị từ chối, frame/rate có giới hạn, xuôi thứ tự, ACK gating, heartbeat/backpressure và cleanup theo bộ kiểm. | [Network](../../tests/network.test.ts) · [Stability](../../tests/stability.test.mjs) |
| Retention và tính toàn vẹn ghi | PASS trong phạm vi. Combat grace, hard cap, rebind, hit/defeat trong retention, khóa hàng/CAS, pending writer, ambiguous COMMIT, drain và committed restart checkpoint. Mỗi lý do đóng socket × mỗi trạng thái combat chưa có ma trận đầy đủ. | [Resume](../../tests/resume.test.ts) · [Scheduler](../../tests/persistence.test.ts) · [WS DB](../../tests/database/gameplay-auth.test.ts) |
| PostgreSQL metadata và migration | PASS. 6 migration applied, 7 bảng và 51 cột nghiệp vụ, 0 schema fixture theo prefix đã xác minh, role local tách. Production least privilege là cổng còn mở. | [DB foundation](../../tests/database/foundation.test.ts) · [Kết quả local](SECURITY_AUDIT.md#postgresql-và-persistence) |
| Browser | PASS cho UI fixture và expiry/login thật. `SERVER_FULL` và `CHARACTER_SAVE_PENDING` được phát vào WorldFlow trong browser fixture, giữ backend HTTP thật. Điều kiện backend phát hai mã trong browser, Firefox, screen reader và playtest thủ công NOT RUN. | [JSON, ảnh, cleanup](../../benchmarks/results/phase37a/ui-fixture/2026-12-05T20-46-13-760Z/results.json) |
| Dependency và bí mật | PASS cho probe xác định. npm audit 0 advisory, không trùng literal ở tập kiểm, env local không tracked. Scan ảnh trực quan đầy đủ, các biến thể mã hóa và lịch sử ngoài ref local NOT RUN. | [Audit](SECURITY_AUDIT.md#dependency-và-bí-mật) |

## Tái lập

```powershell
npm.cmd run db:health
npm.cmd run db:migrate:status
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
npm.cmd ls --depth=0 --json
npm.cmd audit --json
git check-ignore .env.local
git ls-files -- .env.local .env.example
node --env-file=.env.local scripts/benchmark/security-ui-browser.mjs benchmarks/results/phase37a/ui-fixture
```

Kiểm quyền DB lấy current user từ `pg_roles`, quyền hiệu lực từ `has_database_privilege`/`has_schema_privilege`, ownership từ `pg_database`/`pg_class` và trạng thái SSL của phiên đang kiểm từ `pg_stat_ssl`. Kiểm binary build và artefact bằng phép dò exact-match trong bộ nhớ và báo số lượng file và match đã redaction. File JSON/screenshots do fixture xuất vào thư mục evidence đã được ignore.

## Thứ tự triển khai đề xuất cho 3.7B

1. **P0 trước môi trường chia sẻ** · GGD-SEC-02/04. Xác định proxy HTTPS/WSS và DB transport theo môi trường, chia quyền migrator/runtime. 3.7C chạy lại workflow bằng role hạn chế, xác minh TLS và response headers trên endpoint staging đã được phê duyệt.
2. **P1 trước nghiệm thu auth/admission** · GGD-SEC-01/03/05. Chốt hợp đồng đăng ký với sản phẩm, tách budget theo danh tính đáng tin cậy và kiểm ảnh hưởng của refresh chưa xác thực. 3.7C chạy hồi quy phản hồi, concurrency/latency và cleanup qua proxy, đồng thời giữ quota, lease, fencing và trải nghiệm local hiện tại.
3. **P2 khả năng vận hành** · GGD-SEC-06/07/08. Chốt chính sách credential reuse và sự cố mất phản hồi, thêm mẫu env có placeholder và audit event đã redaction. 3.7C xác nhận không lộ bí mật và các đường revoke/refresh trong nhiều phiên.
4. **Quyết định sản phẩm** · GGD-SEC-09. Chốt retention và profile nhân vật, các SLA checkpoint và nhu cầu bổ sung xác minh Firefox, AT, LAN/WAN hoặc human playtest. 3.7D mới phân loại nghiệm thu toàn Phase 3 sau khi có bằng chứng tương ứng.

Phase 3.7A ghi nhận trạng thái kiểm toán và bằng chứng. Kiểm chấp nhận triển khai, khắc phục các phát hiện và duyệt profile thuộc các cổng nêu trên.


## Phase 3.7B

Thêm kiểm CLI role/ledger, proxy trust, DB TLS, registration feedback và rollback rotation khi quota hết. Chrome xác nhận backend thật gửi SERVER_FULL và CHARACTER_SAVE_PENDING, rồi về roster hoặc vào lại từ checkpoint tùy tình huống. Các test fixture và lệnh chạy lại được ghi trong báo cáo 3.7B. [Kết quả và lệnh](SECURITY_HARDENING.md)

## Cổng thực thi Phase 3.7C

Baseline, proxy/TLS, rate limit, logging và checkpoint được truy vết trong [bảng cổng tích hợp](INTEGRATED_SECURITY_TESTING.md). Các workload ordinary, fault và soak giữ bộ ngưỡng Phase 3.5, chạy nối tiếp và ghi từng attempt vào thư mục riêng. [Cấu hình benchmark](../benchmarks/SECURITY_RELIABILITY.md)
