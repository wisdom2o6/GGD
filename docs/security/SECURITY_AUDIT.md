# Kiểm toán bảo mật GGD Phase 3.7A

**Hoàn thành kiểm toán trong phạm vi source, cấu hình local và fixture.** Ngày 06/12/2026, Node 24.11.1, npm 11.12.1, Windows và PostgreSQL 18.6. Phase 3.6 giữ trạng thái **CONDITIONALLY ACCEPTED**. Kết quả bảo mật cho môi trường triển khai còn các cổng riêng. [Mô hình đe dọa](THREAT_MODEL.md) · [Danh mục phát hiện](SECURITY_FINDINGS.md)

## Phương pháp và đường cơ sở

Rà soát mã, luồng tin cậy STRIDE, cấu hình đã áp dụng và quyền DB chỉ đọc. Đối chiếu các ca unit, HTTP và WebSocket đã có với cập nhật browser fixture. Dùng OWASP, IETF và CWE để phân loại bằng chứng và ghi điều kiện còn thiếu. Các ca ghi dữ liệu chạy trong schema disposable của `ggd_test`. Audit đọc cấu trúc/quyền `ggd_dev` qua catalog và lệnh trạng thái migration. Workspace có thay đổi Phase 3.6 từ đầu. Các thay đổi Phase 3.7A gồm tài liệu và một fixture UI.

| Lệnh đã chạy theo thứ tự | Kết quả |
| --- | --- |
| `npm.cmd run db:health` | 18.6 |
| `npm.cmd run db:migrate:status` | 6/6 applied, 0 pending. Metadata xác nhận 7 bảng nghiệp vụ, 51 cột. |
| `npm.cmd run typecheck` và `npm.cmd run build` | Exit 0. Vite build giữ initial JS 15,26 kB gzip. |
| `npm.cmd test` | 176/176, 0 skip, khoảng 22,3 giây. |
| `npm.cmd run test:db` | 52/52, 0 skip, khoảng 71,6 giây, concurrency 1. |
| Browser fixture `security-ui-browser.mjs` | 4 nhóm đạt, gồm hai ca world UI tổng hợp, một ca hết hạn DB rồi login lại và một ca guest độc lập. |

Các phép đo 50 vòng đời và benchmark 8/64 ở Phase 3.6 là bằng chứng trước đó. Truy vấn hậu kiểm còn 0 schema theo các mẫu tên fixture ở DB test. [Logs Phase 3.7A](../../benchmarks/results/phase37a/) · [Kiểm dọn schema](../../benchmarks/results/phase37a/db-cleanup.json) · [Ma trận nghiệm thu Phase 3.6](../benchmarks/UI_ACCEPTANCE.md) · [Các cổng chạy lại](SECURITY_TEST_PLAN.md)

## Xác thực và phiên

**Password.** Argon2id v19 với salt ngẫu nhiên 16 byte, output 32 byte, 19.456 KiB, 2 lượt, parallelism 1 tại local. Slot 2 và queue 8. Hash đang chạy giữ slot tới khi trả kết quả. Abort dọn waiter. Verify lọc định dạng/hash cost trước native code. Username ASCII 4–32 ký tự, email ASCII tối đa 254 ký tự, canonical lowercase. Mật khẩu giữ nguyên Unicode hợp lệ, 15–128 code point, từ chối surrogate đứng lẻ. Login sai hoặc account không active có phản hồi chung. Account thiếu dùng một dummy hash. Kiểm functional đã chạy. Chênh timing theo account/hash cost/DB chưa được đo. Đăng ký có khác biệt phản hồi được xác nhận tại GGD-SEC-01. [Password](../../src/server/auth/password.ts) · [Auth service](../../src/server/auth/service.ts) · [Trường dữ liệu](../../src/shared/authFields.ts)

**Hạn mức auth.** Bốn map giới hạn 4.096 khóa mỗi map theo clock monotonic. Login tại local 5 lỗi/định danh và 30 request/peer trong 5 phút. Register 5/peer trong 15 phút. Refresh giới hạn 120/peer và 30/session trong một phút. Tạo nhân vật giới hạn 8/account trong một phút. Rate-limit trả Retry-After theo handler. Forwarded headers bị bỏ qua. Rate thuộc một tiến trình và hết trạng thái khi restart. [HTTP](../../src/server/auth/http.ts) · [Limiter](../../src/server/auth/policy.ts)

**JWT.** HS256 và `at+jwt` tường minh, secret base64url chính tắc tối thiểu 32 byte (độ ngẫu nhiên thực tế không thể kết luận từ chiều dài). Verifier kiểm chữ ký, issuer, audience, typ, UUID sub/sid/jti, iat không ở tương lai, exp hợp lệ và TTL. Token tối đa 2.048 ký tự cú pháp hợp lệ. TTL access local 900 giây và bị cắt theo hạn tuyệt đối phiên. Phiên local tối đa bảy ngày. Việc cấp quyền tiếp tục kiểm đúng account/session còn active trong DB. Test có token sai chữ ký, issuer/audience, quá hạn và claim sai. `jti` dùng định danh, không phải nonce dùng một lần. [JWT](../../src/server/auth/tokens.ts) · [Cấu hình](../../src/server/auth/config.ts) · [RFC 8725](https://www.rfc-editor.org/rfc/rfc8725.html)

**Refresh và revoke.** Secret 32 byte từ CSPRNG, DB chứa digest SHA-256 và metadata phiên. Rotate có khóa và điều kiện digest/owner/expiry/revoke. Chỉ một refresh đồng thời thành công, digest cũ bị từ chối. Client gộp promise refresh và dùng Web Locks nếu có, kiểm identity generation để lọc callback muộn. Logout thực hiện revoke DB trước callback socket, rồi xóa cookie. Cookie host-only, Path=/api/auth, HttpOnly, SameSite=Strict, Max-Age, Secure theo profile. Local dùng ngoại lệ loopback HTTP. Mất response rotate sau commit có thể buộc đăng nhập lại. Không có bảng reuse lineage, lịch sử rotate hoặc tự động revoke gia đình token. Password reset, xác minh email, MFA, breached-password check, quản lý phiên và revoke toàn account chưa triển khai. [Token và cookie](../../src/server/auth/tokens.ts) · [Rotation](../../src/server/db/repositories.ts#L141) · [Client](../../src/client/network/AuthClient.ts)

## HTTP, trình duyệt và quyền sở hữu

- Listener auth dùng header tối đa 8 KiB, thời gian header/request 10 giây, handler deadline 10 giây và 32 request được nhận đồng thời. JSON tối đa 8 KiB, UTF-8 strict, từ chối content encoding và media type ngoài contract, refresh/logout/session đọc body rỗng. Auth và Create kiểm tập trường, API trả mã an toàn, Retry-After thích hợp, no-store và nosniff. POST yêu cầu Origin chính xác. Protected GET cần bearer, không nhận quyền từ cookie refresh. Cấu hình reverse proxy không có trong phạm vi chạy. [HTTP router](../../src/server/auth/http.ts) · [Listener](../../src/server/GameServer.ts#L105)
- Browser giữ access token trong bộ nhớ, lưu cookie qua trình duyệt, gửi HTTP cùng origin. Socket auth đặt token trong frame, URL gameplay chọn mode và endpoint. Escape/roster/navigation có guard lifecycle. Tên và lỗi được hiển thị bằng `textContent`, không tìm thấy unsafe `innerHTML` trong src. `ggdCharacterDev` cấp handle auth/character chỉ qua route `import.meta.env.DEV`. Audit build local không có sourcemap và không trùng credential theo scan. Cấu hình công khai dùng hai giá trị Vite có chủ đích. [Entry](../../src/client/main.ts) · [Routes](../../src/client/ui/routes.ts) · [DOM](../../src/client/ui/dom.ts)
- Roster, details và catalogs dùng identity của server. Details scope SQL theo account và ID, peer account nhận 404 theo bộ kiểm. Form create chỉ mở tên/classId. Mọi field có quyền được server gán. Khóa quota theo account, recheck account/session/token, kiểm catalog và transaction character/stats chống race, lỗi FK và ghi một phần. Quota 3 và chỉ Kiếm Tu theo development. Client kiểm thế hệ tài khoản khi giữ selection/nhận phản hồi. Đọc roster/details theo quyền tại đầu request. Khả năng chặn tức thì một read đã được nhận trước thời điểm revoke chưa có cổng riêng. [Character Service](../../src/server/characters/service.ts) · [Repository](../../src/server/db/repositories.ts) · [Test thật](../../tests/database/characters.test.ts)

## WebSocket, controller và gameplay

- Auth listener xác thực chính xác Origin và `/play`, query trên URL bị từ chối và cần subprotocol auth legacy hoặc compact. Server có hai chế độ. Client đã bật auth không fallback guest khi thất bại. Guest là profile dev riêng. Frame auth tối đa 2.304 byte, gameplay 1.024 byte, format/version rõ. Auth/JOIN/initial sync gác input bằng challenge/tick/ACK, sau đó chỉ controller đang sống mới giao ý định cho GameWorld. [Protocol](../NETWORK_PROTOCOL.md) · [Auth parser](../../src/shared/authProtocol.ts) · [Server](../../src/server/GameServer.ts)
- Registry guard Character ID, account, controller hiện hành, thế hệ projection/persistence và trạng thái socket. Handoff JOIN và resume recheck dữ liệu DB. Controller cũ và async completion muộn bị fence. Renewal yêu cầu cùng phiên và giữ runtime UUID. Logout ngay sau commit. Deactivation/revoke ngoài tiến trình đi qua batch khoảng 4–5 giây, lease cứng 10 giây kể từ bắt đầu phép đọc hợp lệ. Khi DB lỗi, lease không được kéo dài và guard vẫn kiểm theo từng bước. Kết quả không quy thời gian thực thành SLA nếu scheduler bị trì hoãn. [Runtime authorization](../../src/server/auth/gameplay.ts) · [Regression PostgreSQL/WS](../../tests/database/gameplay-auth.test.ts)
- Hợp đồng gameplay nhận seq, move trong [-1,1], aim trong [0,1] và action id/type đã định nghĩa. Parser giới hạn kiểu, trường, số hữu hạn và biên. GameWorld bỏ seq cũ, action trùng/hết hạn và giới hạn queue. Player, GameWorld và collision quyết định X/Y, HP, damage, hit, projectile owner, cooldown, invulnerability, respawn. Base stats và persistence version đi từ DB qua server, không nằm trong hợp đồng input. Client sửa đổi vẫn có thể tự động chọn ý định hợp lệ. Mức phát hiện tự động hóa gameplay ngoài phạm vi. [Shared protocol](../../src/shared/protocol.ts) · [GameWorld](../../src/server/GameWorld.ts) · [Player](../../src/shared/Player.ts)
- Cleanup đóng/kẹt transport, heartbeat, rời tự nguyện, logout và mất quyền dùng đường release/controller removal, server neutralize input. Sau ACK, entity đủ điều kiện giữ theo 15/30/5 giây. Positive server damage có thể gia hạn trong hard cap. Failed pre-ACK rebind giữ deadline, controller sau resume cần hoạt động liên tục đủ grace để mở lượt mới. Test hiện có xác nhận state combat, sát thương và respawn trong retention. Chưa có ca browser ghép từng lý do đóng socket với từng giai đoạn combat. BR58 chỉ được xác nhận trong retention. [Retention](../design/CHARACTER_RESUME.md) · [Phase 3.5](../PHASE_3_5_ACCEPTANCE.md)

## PostgreSQL và persistence

SQL parameter hóa giá trị, ghép identifier schema qua allowlist, SQL migration là nguồn local cố định và kiểm checksum. Pool local 4 connection, queue 8, acquire 2 giây, statement 5 giây, driver reply 6 giây và idle-in-transaction 10 giây. Transaction xử lý BEGIN/COMMIT/ROLLBACK, xác nhận command COMMIT, discard connection khi cần. Role dev/test riêng, cả hai sở hữu DB của mình và có CREATE trong public. Dev sở hữu tám bảng tính cả ledger. Không superuser, CREATEDB, CREATEROLE, replication, BYPASSRLS hoặc direct membership trong metadata quan sát. Hai kết nối loopback báo TLS tắt. Không kiểm quyền chéo bằng thao tác trên database ngoài phạm vi. [Database](../../src/server/db/database.ts) · [Cấu hình](../../src/server/db/config.ts) · [Quyền quan sát được](../../benchmarks/results/phase37a/db-roles.json) · [PostgreSQL privileges](https://www.postgresql.org/docs/current/ddl-priv.html)

Projection X/Y lấy từ simulation, kiểm finite và biên theo bán kính, lưu theo revision, autosave mặc định 30 giây, hai job và tối đa 64 owner. CAS đi qua character/account/version và map cho vị trí runtime. Mismatch hoặc unknown commit quarantine, không rebase/replay mù. Recovery đọc trạng thái đã commit dưới row lock. Admission giữ thế hệ và write barrier tới khi trạng thái đủ điều kiện. Finalization freeze tại despawn, chờ write cũ, retry hữu hạn cho lỗi trước commit và shutdown deadline 10 giây. Crash hoặc outage có thể mất thay đổi từ checkpoint cuối. Current HP, cooldown và transient defeat không nằm trong snapshot PostgreSQL. [Scheduler](../../src/server/characters/persistence.ts) · [Finalization](../design/CHARACTER_FINALIZATION.md) · [Bằng chứng Phase 3.5](../benchmarks/PERSISTENCE_ACCEPTANCE.md)

## Ngân sách tài nguyên

| Biên | Ngân sách đã rà |
| --- | --- |
| HTTP/Argon2 | 32 handler, header/body 8 KiB, deadline 10 giây. Argon2 2 hoạt động + 8 đợi. Character service 2 tác vụ. |
| Transport/WS | 72 transport được theo dõi và 64 admission slot. Hạn frame 1.024/2.304 byte, 60 message/giây burst 90, deadline admission 5 giây, heartbeat 15 giây và backlog 64 KiB có ngoại lệ một frame trên queue rỗng. Giới hạn backlog ứng dụng không đo toàn bộ socket buffer hệ điều hành. |
| Authorization | 4 job, 96 lượt AUTH mới/giây theo map chung, job deadline 5 giây và batch/lease giới hạn. |
| Runtime/persistence | 64 entity/owner, projectile cap 384, combat-event cap 128, 2 save job và giới hạn pool/queue. |
| Client | NetworkClient auth tối đa sáu retry sau lần đầu, delay có jitter, cap nominal 30 giây. Guest đi theo vòng reconnect dev riêng. Cleanup cancel timer và callback fencing. |

Ca bounded hiện có kiểm HTTP body/abort, hash queue, timeout DB, frame không hợp lệ, rate limit, backlog, cleanup và admission slot. Chưa đo topology proxy, starvation liên tiến trình, LAN/WAN hoặc mức tải cam kết sản phẩm. [Test plan](SECURITY_TEST_PLAN.md)

## Dependency và bí mật

`npm.cmd ls --depth=0` đối chiếu manifest/lockfile với cài đặt. Runtime argon2 0.45.2, jose 6.2.19, pg 8.23.1, ws 8.23.1. Dev Vite 8.3.8, TypeScript 7.0.2, @types/node 24.19.4, @types/pg 8.23.1 và @types/ws 8.18.2. `npm.cmd audit --json` ngày 06/12/2026 trả exit 0, 0 advisory ở mọi mức cho cây đã audit. Chưa đánh giá provenance, Node/PostgreSQL binary hoặc OS bằng npm audit. [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/) · [Báo cáo local](../../benchmarks/results/phase37a/npm-audit.json)

`.env.local` ignore và không tracked. `.env.example` chưa có. Kiểm literal các credential cấu hình hiện tại có thể đối chiếu trong bộ nhớ, và chỉ xuất số đếm. 174 file tracked, 5 file build và 1.884 file bằng chứng thuộc các loại log/JSON/text/CSV/PNG có 0 match byte. Không thấy exact match trong patch của tối đa 100 commit gần nhất trên các ref local và các đường dẫn liên quan. Không có credential-like key `VITE_*` trong tệp đã rà. Scan byte PNG không kiểm chữ hiển thị hoặc metadata đã mã hóa. Audit đã xem một số ảnh fixture, chưa đọc trực quan toàn bộ ảnh lịch sử. Kết quả giới hạn bởi literal, tập file và giá trị hiện tại. [Tóm tắt đã redaction](../../benchmarks/results/phase37a/secret-summary.json)

## Kết quả UI và bài tiếp theo

Chrome 158.0.8127.108 kiểm thông báo retry/failure của `SERVER_FULL` và `CHARACTER_SAVE_PENDING`, đường về roster, và không phát sinh Canvas/socket cho ca tổng hợp. Đây là fixture của WorldFlow. Bộ backend hiện có xác nhận hành vi admission và finalization ở mức PostgreSQL/WebSocket. Browser mới cũng xác nhận phiên hết hạn thật trong DB không khôi phục khi reload và login mới đọc lại roster. Không tìm thấy Firefox trong PATH hoặc đường dẫn cài đặt chuẩn. Narrator có trên máy, phần thực hành với screen reader và playtest thủ công chưa chạy. [Fixture](../../scripts/benchmark/security-ui-browser.mjs) · [JSON và ảnh](../../benchmarks/results/phase37a/ui-fixture/2026-12-05T20-46-13-760Z/results.json)

Một lỗ hổng mức Low được xác nhận, tám mục còn lại là cấu hình, rủi ro tiềm năng hoặc giới hạn. Ưu tiên 3.7B là thu hẹp quyền runtime DB, chốt proxy/TLS, xử lý khác biệt phản hồi đăng ký và kiểm budget refresh/admission. [Danh mục phát hiện](SECURITY_FINDINGS.md) · [Kế hoạch kiểm và triển khai](SECURITY_TEST_PLAN.md)

Tham chiếu phương pháp. [OWASP Top 10](https://owasp.org/projects/top-ten) · [OWASP WebSocket Security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)


## Phase 3.7B

Cập nhật Phase 3.7B trong báo cáo hardening. Phân loại ở phần trên lưu nguyên bằng chứng audit 3.7A. [Báo cáo hardening](SECURITY_HARDENING.md)
