# Danh mục phát hiện Phase 3.7A

Mức độ phản ánh tác động trong phạm vi đã rà soát. Một khác biệt phản hồi đã được xác nhận là lỗ hổng mức Low. Các mục Medium dưới đây là điểm yếu cấu hình đã quan sát hoặc nguy cơ cần xác minh trước triển khai. Không phát hiện Critical hoặc High trong các kiểm tra đã làm. Chưa gán CVSS vì chưa có topology triển khai và phạm vi ảnh hưởng thực tế. [Báo cáo kiểm toán](SECURITY_AUDIT.md)

| ID | Mức độ · trạng thái | Thành phần và ranh giới | Chủ trì |
| --- | --- | --- | --- |
| GGD-SEC-01 | Low · lỗ hổng xác nhận | Auth HTTP, B1, STRIDE I | 3.7B + sản phẩm |
| GGD-SEC-02 | Medium · cấu hình local đã xác nhận | DB runtime, B4/B5, STRIDE E/T | 3.7B + DBA |
| GGD-SEC-03 | Medium · nguy cơ triển khai | Proxy/HTTP/WS, B1, STRIDE D | 3.7B, xác minh 3.7C |
| GGD-SEC-04 | Medium · giả định triển khai chưa xác minh | TLS và headers, B1/B4/B5, STRIDE S/I/T | 3.7B, xác minh 3.7C |
| GGD-SEC-05 | Low · điểm yếu tiềm năng | Refresh admission, B1, STRIDE D | 3.7B |
| GGD-SEC-06 | Low · giới hạn thiết kế | Phiên/JWT, B1/B2, STRIDE S | 3.7B + sản phẩm |
| GGD-SEC-07 | Low · khoảng trống vận hành | Auth/WS logging, B5, STRIDE R | 3.7B, xác minh 3.7C |
| GGD-SEC-08 | Informational · thiếu mẫu cấu hình | Launcher và env, B5, STRIDE I | 3.7B |
| GGD-SEC-09 | Informational · giới hạn sản phẩm | Retention/persistence, B2/B3, STRIDE T | Sản phẩm, 3.7D |

## GGD-SEC-01 · Đăng ký tiết lộ tình trạng trùng định danh

**Điều kiện và tác động.** Từ bề mặt đăng ký dành cho người chưa đăng nhập, phản hồi phân biệt đăng ký thành công với định danh bị ràng buộc unique. Sự khác biệt làm lộ thông tin tồn tại của định danh. Tác động đã xác nhận là tiết lộ thông tin, chưa có bằng chứng chiếm tài khoản.

**Bằng chứng và giảm thiểu.** Regression đăng ký chạy trên schema cô lập xác nhận thành công và duplicate conflict. Mã lỗi chung cho username/email cùng giới hạn đăng ký theo peer giảm thông tin trả về. Đường login dùng lỗi xác thực chung và dummy verify riêng. [Auth service](../../src/server/auth/service.ts#L52) · [HTTP regression](../../tests/database/authentication.test.ts#L81) · [CWE-204](https://cwe.mitre.org/data/definitions/204.html)

**Khắc phục và kiểm lại.** Thống nhất phản hồi quan sát được theo chính sách đăng ký, cân nhắc UX đối soát khi mạng lỗi. Regression kiểm trạng thái/body và nội dung UI theo fixture đã có hoặc chưa có định danh, đồng thời giữ unique, quota request, không tạo tài khoản lặp và không suy diễn chênh timing từ kiểm functional.

## GGD-SEC-02 · Kết nối runtime dùng role sở hữu database

**Điều kiện và tác động.** Nếu credential runtime có quyền như role dev hiện tại được đưa vào triển khai, sự cố ở biên DB có phạm vi sửa schema và dữ liệu rộng hơn nhu cầu ứng dụng. Đã xác nhận quyền local qua danh mục PostgreSQL, chưa xác nhận ứng dụng có đường SQL tùy ý.

**Bằng chứng và giảm thiểu.** Role dev sở hữu database, có quyền CREATE trên DB/schema public, sở hữu tám bảng gồm migration ledger. Role test riêng sở hữu DB test, có quyền tạo schema disposable. Cả hai không có superuser, CREATEROLE, CREATEDB, replication, BYPASSRLS hoặc membership trực tiếp trong lần đọc. Repository dùng SQL tham số. [Database wrapper](../../src/server/db/database.ts#L31) · [Quyền PostgreSQL](https://www.postgresql.org/docs/current/ddl-priv.html)

**Khắc phục và kiểm lại.** Tách owner/migrator với runtime và cấp quyền từng thao tác. Kiểm metadata quyền, đủ quyền cho auth/character/final save, từ chối DDL ngoài vai trò migrator, rồi chạy lại bộ SQL trên hai database đã phân vai. Giữ role fixture riêng.

## GGD-SEC-03 · Hạn mức theo peer và khả năng chia sẻ tài nguyên

**Điều kiện và tác động.** Sau proxy loopback, peer có thể gom nhiều người chơi vào một nhóm rate limit. Kết nối trước AUTH sử dụng ngân sách transport chung. Ảnh hưởng dự kiến là từ chối nhầm hoặc suy giảm admission, phụ thuộc topology và tải.

**Bằng chứng và giảm thiểu.** HTTP lấy địa chỉ socket và bỏ qua forwarded headers. WebSocket và HTTP có deadline, dung lượng hữu hạn, job quota và cleanup. Chưa đo fairness qua reverse proxy hoặc nhiều nguồn thật. [HTTP handler](../../src/server/auth/http.ts#L93) · [WebSocket admission](../../src/server/GameServer.ts#L134) · [Các cổng tải hiện có](SECURITY_TEST_PLAN.md)

**Khắc phục và kiểm lại.** Định nghĩa proxy được tin cậy và cách gắn client identity tại edge, bổ sung ngân sách pre-auth phù hợp nếu phép đo cho thấy cần. Kiểm hai luồng người dùng cô lập, mất header và giới hạn kết nối/latency/cleanup với tải được duyệt.

## GGD-SEC-04 · TLS và policy headers tại biên triển khai chưa xác minh

**Điều kiện và tác động.** HTTP loopback được cấu hình rõ cho dev. Nếu cấu hình DB hiện tại dùng với máy chủ ngoài loopback, driver đang đặt `ssl: false`. CSP, chống nhúng, HSTS và policy referrer phụ thuộc edge. Thiếu cấu hình tương ứng khi triển khai có thể làm giảm bảo vệ dữ liệu trên đường truyền và tài liệu web.

**Bằng chứng và giảm thiểu.** Cấu hình auth yêu cầu bind backend loopback. Cookie Secure mặc định, chỉ cho cấu hình insecure với loopback HTTP. DB thật dùng loopback và xác nhận TLS tắt. API đặt no-store/nosniff. Chưa có topology production để kiểm header end-to-end. [Auth config](../../src/server/auth/config.ts#L5) · [DB pool](../../src/server/db/database.ts#L36) · [HTTP headers](../../src/server/auth/http.ts#L195)

**Khắc phục và kiểm lại.** Chốt hợp đồng reverse proxy HTTPS/WSS và chứng chỉ DB từ xa, kiểm fail closed khi triển khai sai, kiểm chính sách bảo mật trên trang/bundle/auth response ở đích staging. Giữ lệnh chạy local hiện hành.

## GGD-SEC-05 · Refresh quota có ranh giới tin cậy cần thu hẹp

**Điều kiện và tác động.** Khả năng ảnh hưởng giới hạn làm mới của một phiên phụ thuộc việc một bên khác biết định danh phiên và có thể gửi yêu cầu đến HTTP. Chỉ rà soát tĩnh, chưa xác nhận ảnh hưởng thực tế hay định lượng mức độ.

**Bằng chứng và giảm thiểu.** Quota theo ID áp dụng sau parse cookie và trước bước xác minh digest của refresh. Hạn theo peer và cap map giới hạn tải. Rotate vẫn bắt buộc đúng digest. [HTTP refresh](../../src/server/auth/http.ts#L151) · [Repository rotation](../../src/server/db/repositories.ts#L141)

**Khắc phục và kiểm lại.** Tách budget kiểm credential chưa xác thực khỏi quota gắn với phiên đã xác minh. Kiểm rằng lỗi refresh của một fixture không làm mất khả dụng của một phiên hợp lệ khác và giới hạn job/DB vẫn được giữ.

## GGD-SEC-06 · Bearer có thể dùng lại, refresh không có lịch sử reuse

**Điều kiện và tác động.** Quyền của bearer đang hợp lệ phụ thuộc việc giữ bí mật token. Khả năng dùng lại kéo dài trong thời hạn token hoặc đến khi phiên bị thu hồi theo chính sách. Mất phản hồi rotation có thể buộc đăng nhập lại. Password reset, xác minh email, breached-password check, MFA, màn quản lý phiên và revoke toàn account chưa triển khai.

**Bằng chứng và giảm thiểu.** `jti` được cấp và kiểm kiểu. Xác minh không tra danh sách tiêu thụ per-token. Rotation thay digest hiện hành và từ chối digest cũ. Schema không lưu lineage. Hạn tuyệt đối, logout DB, lease, cookie scope và memory-only giảm cửa sổ. [JWT](../../src/server/auth/tokens.ts#L7) · [Rotation](../../src/server/db/repositories.ts#L141) · [RFC 8725](https://www.rfc-editor.org/rfc/rfc8725.html)

**Khắc phục và kiểm lại.** Chốt chính sách đối với bearer bị lấy cắp, reuse và lost response trước khi thay credential format hay schema. Kiểm rotation đồng thời, ambiguous response, revoke/lifecycle và cách ly nhiều tab theo quyết định được duyệt.

## GGD-SEC-07 · Thiếu audit trail bền vững của sự kiện bảo mật

**Điều kiện và tác động.** Khi điều tra một sự cố ở nhiều request, log hiện có hạn chế khả năng nối sự kiện login, từ chối quyền và revoke. Chưa rà soát hạ tầng log ngoài process.

**Bằng chứng và giảm thiểu.** Handler có request ID, mã lỗi an toàn và log 5xx. WS có metrics phase/job/release. Chưa tìm thấy audit stream bền vững cho các chuyển phiên. [HTTP](../../src/server/auth/http.ts#L195) · [Server](../../src/server/index.ts#L50)

**Khắc phục và kiểm lại.** Bổ sung log có schema và redaction, giữ dung lượng và retention hữu hạn. Regression kiểm khả năng liên kết sự kiện và scan output để chặn credential/body nhạy cảm.

## GGD-SEC-08 · Chưa có mẫu env để phân rõ cấu hình công khai

**Điều kiện và tác động.** Người cấu hình mới có nguy cơ dùng sai prefix hoặc sao chép giá trị thật vào tài liệu. Không phát hiện giá trị trùng literal đã kiểm trong build, lịch sử giới hạn hoặc bằng chứng đã quét.

**Bằng chứng và giảm thiểu.** `.env.local` được ignore và không tracked, `.env.example` chưa có. Vite client dùng hai biến `VITE_WS_AUTH` và `VITE_WS_URL`. [Ignore](../../.gitignore) · [Entry](../../src/client/main.ts#L8) · [Gameplay URL](../../src/client/gameplay.ts#L14)

**Khắc phục và kiểm lại.** Thêm mẫu placeholder đã rà, phân định biến server và biến public, kiểm artefact khi build với cấu hình thử.

## GGD-SEC-09 · Retention và checkpoint là giới hạn đã biết

**Điều kiện và tác động.** Mất quyền controller có thể giữ entity trong cửa sổ 15/30/5 giây của profile development. Hết retention, fresh load hoặc process restart tái tạo HP/cooldown/defeat. Crash hoặc DB outage có thể làm mất thay đổi sau checkpoint cuối đã commit.

**Bằng chứng và giảm thiểu.** Grace giữ state runtime và chỉ sát thương dương đã xác nhận mới gia hạn. Failed rebind không gia hạn, controller chạy liên tục đủ grace mới mở đợt giữ mới. Finalization/CAS và recovery bảo vệ checkpoint khỏi writer cũ. BR58 vẫn đạt một phần. [Retention](../../src/server/auth/gameplay.ts#L90) · [Nghiệm thu persistence](../PHASE_3_5_ACCEPTANCE.md)

**Khắc phục và kiểm lại.** Xin duyệt profile và retention trước khi mở rộng nghiệm thu và quyết định persistence combat theo yêu cầu sản phẩm. Kiểm vòng đời và checkpoint theo profile được duyệt.


## Phase 3.7B

GGD-SEC-01 có thông báo đăng ký chung tại UI, vẫn còn khác biệt 201/409. GGD-SEC-02 có role restricted đạt trong fixture, còn chờ chuyển credential ggd_dev. GGD-SEC-03/04 có profile proxy và DB TLS, nghiệm thu triển khai tùy topology đích. GGD-SEC-05 đo quota với credential hợp lệ và giữ digest khi rotation bị từ chối. GGD-SEC-08 đã có mẫu placeholder. GGD-SEC-06/07/09 giữ trạng thái audit. [Ma trận bằng chứng 3.7B](SECURITY_HARDENING.md)
## Phase 3.7C

| ID | Kết luận và bằng chứng mới |
| --- | --- |
| GGD-SEC-01 | Giảm tiết lộ ở nội dung lỗi. HTTP 201/409 vẫn phân biệt được. Đo timing đăng ký **NOT RUN**. |
| GGD-SEC-02 | Runtime restricted **PASS** trong cluster disposable. Chuyển `ggd_dev` **FAIL** theo cổng role separation, vì cấu hình vẫn dùng owner và DBA chưa provision role. |
| GGD-SEC-03 | Hợp đồng proxy một hop và hai nguồn socket loopback **PASS** cho cổng quota độc lập. Nguồn phụ làm mới thành công sau 429 của nguồn chính. Cả DB và hash trả busy khi burst chia sẻ tài nguyên. Fairness giữa máy vật lý vẫn mở. |
| GGD-SEC-04 | PostgreSQL TLS verify-full **PASS** cho phiên loopback, thiếu trust và hostname sai bị từ chối. TLS trên mạng DB riêng và HSTS/policy staging **NOT RUN**. |
| GGD-SEC-05 | Giữ 120 refresh/peer và 30 refresh/session mỗi phút. Quota session/peer trả 429 với Retry-After và phiên hợp lệ khác tiếp tục khi còn ngân sách. Renewal hồi phục sau DB contention ở workload chẩn đoán. |
| GGD-SEC-06 | Bearer có thể dùng lại đến khi hết hạn hoặc revoke. Refresh rotation không lưu lineage. Fixture bỏ phản hồi sau rotation, cookie cũ bị từ chối và login mới hoạt động. |
| GGD-SEC-07 | Bổ sung JSON Lines và tương quan, với đầu ghi và buffer hữu hạn. Lưu bền vững tập trung và khả năng truy vấn lại **NOT RUN**. |
| GGD-SEC-08 | Mẫu placeholder và `.env.local` ignored/untracked được xác nhận. Scan 5 file build và 156 artifact của Phase 3.7C có 0 match. |
| GGD-SEC-09 | BR58 một phần trong retention. BR59 giới hạn ở state đang giữ hoặc các trường đã commit. Crash/outage có thể mất thay đổi sau checkpoint cuối. |

## Preflight Phase 3.7D

GGD-SEC-02 vẫn mở. Cổng role separation trên persistent **FAIL** ngày 12/12/2026. Login runtime hiện tại sở hữu database và ledger, có CREATE ở database và schema, và trả `RUNTIME_PRIVILEGES` khi gọi bộ kiểm quyền. DBA cần provision login hạn chế rồi chạy hậu kiểm trước khi đóng phát hiện. [Runbook và catalog](DATABASE_PRIVILEGES.md#preflight-phase-37d-ngày-12122026) · [Baseline](../benchmarks/PHASE_3_FINAL_VERIFICATION.md)

[Bằng chứng tích hợp](INTEGRATED_SECURITY_TESTING.md) · [Schema sự kiện](SECURITY_OBSERVABILITY.md)
