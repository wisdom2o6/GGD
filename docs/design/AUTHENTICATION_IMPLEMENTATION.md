# Xác thực tài khoản Phase 3.2

## Kiến trúc và phạm vi

`src/server/index.ts` đọc cấu hình khi bật auth, kiểm tra kết nối và hai bảng đã migrate trước khi lắng nghe. `GameServer.ts` nhận HTTP listener tùy chọn trên cùng cổng nâng cấp WebSocket. `src/server/auth/` chứa cấu hình, validation và rate limit, PasswordService, JWT/cookie, HTTP và dịch vụ account/session. `src/server/db/repositories.ts` tiếp tục là biên truy cập SQL parameterized. Guard `authenticate` trả ngữ cảnh tối thiểu cho code phía server. Public DTO của endpoint session gồm account ID, username và hạn phiên.

WebSocket vẫn cấp phiên guest theo giao thức v1. Tác vụ HTTP có ngân sách riêng với 64 slot gameplay và 72 transport WebSocket. PostgreSQL và Argon2id chạy ngoài `GameWorld.step`, tạo snapshot và WS fan-out. Database giữ bảy bảng, 51 cột nghiệp vụ và sáu migration đã có. Gameplay guest và luyện tập offline vẫn chạy khi auth tắt và thiếu DB.

Yêu cầu học thuật FR01–FR05 và BR01–BR06 được đối chiếu trong ma trận. Định dạng định danh cụ thể, TTL, cookie, mức rate limit và ngân sách tài nguyên là chính sách triển khai. [Ma trận truy vết](REQUIREMENTS_TRACEABILITY.md)

## Dependency và mật khẩu

`argon2@0.45.2` cung cấp async native Argon2id và khai báo kiểu TypeScript. Windows x64 đã cài và dùng prebuilt N-API, cùng Node 24.11.1 và TypeScript 7.0.2. Nền tảng thiếu prebuilt cần toolchain native để build từ source. `jose@6.2.19` là ESM, dùng Web Crypto của Node 24 để ký/xác minh JWT và có kiểu TypeScript. `pg@8.23.1` giữ nguyên. Lần audit registry trong Phase 3.2 trả 0 advisory trên cây dependency hiện tại. [node-argon2](https://github.com/ranisalt/node-argon2) · [jose](https://github.com/panva/jose) · [jose security](https://github.com/panva/jose/security)

- Username dùng 4–32 ký tự ASCII chữ cái, số và underscore. Repository gấp chữ hoa ASCII trước khi ghi hoặc tra. Login phân loại dựa theo dấu `@`.
- Email ASCII tối đa 254 ký tự, local part dot-atom tối đa 64, domain có dấu chấm và label DNS hợp lệ. Cả địa chỉ được gấp chữ hoa ASCII theo schema. Validation kiểm cú pháp. Xác minh quyền sở hữu email và khôi phục mật khẩu thuộc pha sau.
- Mật khẩu 15–128 Unicode code point hợp lệ, bao gồm khoảng trắng và ký tự tổ hợp. So sánh và băm nguyên giá trị. Client gửi trường xác nhận khi đăng ký. Hệ thống chưa có danh sách mật khẩu phổ biến hoặc đã lộ. Có thể thêm danh sách local đã được duyệt ở pha sau.
- Argon2id v19 mặc định 19.456 KiB, 2 vòng, parallelism 1, salt ngẫu nhiên 16 byte và output 32 byte. PostgreSQL lưu dạng PHC. Verify chỉ tiếp nhận dạng PHC và khoảng chi phí máy chủ hỗ trợ. Dummy hash tạo từ giá trị ngẫu nhiên lúc khởi động, dùng cùng cấu hình và giới hạn admission cho tài khoản vắng mặt. Chi phí của hash được tạo dưới cấu hình cũ có thể khác dummy hiện tại. [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

## Access token, refresh và phiên

- JWT dùng HS256 và bí mật ngẫu nhiên tối thiểu 32 byte. Header dùng `typ=at+jwt`. Claims gồm `sub` và `sid` dạng UUID, `iss`, `aud`, `iat`, `exp` và `jti` UUID. Guard kiểm đủ claims, chữ ký và thuật toán, issuer, audience, thời gian dạng số nguyên và thời hạn cấu hình. Clock tolerance bằng 0. Đồng bộ đồng hồ app và DB khi vận hành. Đổi JWT secret làm access token cũ hết hiệu lực, cookie refresh còn hạn có thể xin JWT mới.
- Refresh cookie gồm UUID phiên và 32 byte ngẫu nhiên base64url. UUID dùng định vị row, SHA-256 của phần secret là digest lưu ở DB và dùng làm điều kiện CAS trong SQL. Digest là dữ liệu có độ dài cố định. Ứng dụng không so sánh chuỗi secret trực tiếp. PostgreSQL chỉ trả kết quả cập nhật khi hash khớp.
- Phiên hết hạn tuyệt đối sau bảy ngày theo mặc định. Refresh giữ nguyên hạn gốc. JWT mặc định 15 phút và được cắt theo hạn phiên. Access token có chữ ký hợp lệ vẫn phải qua PostgreSQL để kiểm chủ sở hữu, trạng thái account, hết hạn và revocation trên mỗi lần gọi API bảo vệ.
- Login nhả kết nối lookup trước khi verify mật khẩu, sau đó lấy khóa chia sẻ trên account và kiểm account active cùng hash đã xác minh. Transaction commit row phiên trước khi trả token.
- Refresh khóa account active trước, khóa row session tiếp theo, rồi kiểm `clock_timestamp()`, revocation và digest hiện tại khi cập nhật. Điều kiện expiry được đánh giá sau thời gian chờ khóa. Nếu hai request dùng cùng cookie, một request xoay thành công và request còn lại nhận 401.
- Logout xác minh bearer và thu hồi theo cặp session/account. SQL giữ nguyên `revoked_at` ở các lần gọi lặp. Nếu refresh commit trước logout, token vừa cấp cũng mất quyền khi logout commit. Nếu logout cập nhật trước, refresh trả 401. Các phiên khác của cùng tài khoản tiếp tục hoạt động.
- Schema chỉ lưu refresh hash hiện tại. Khi response xoay thất lạc, cookie cũ nhận 401 và người dùng đăng nhập lại. Lịch sử token-family và phát hiện reuse toàn diện cần thay đổi schema được duyệt. Phase này chưa có job dọn phiên hết hạn hoặc thu hồi toàn tài khoản.

## Biên HTTP, trình duyệt và cấu hình

Bản dev bật HTTP tại một origin loopback, qua Vite proxy nếu dùng client dev. HTTP không an toàn chỉ dùng với `AUTH_COOKIE_SECURE=false` và Origin `localhost`, `127.0.0.1` hoặc `[::1]`. Backend có auth luôn bind vào IP loopback. Môi trường HTTPS cần reverse proxy kết thúc TLS, phục vụ cùng origin frontend, chuyển tiếp HTTP API và upgrade WSS. Đặt `AUTH_COOKIE_SECURE=true` cùng Origin HTTPS chính xác. Auth ở Phase 3.2 chỉ bảo vệ HTTP.

Cookie host-only, `HttpOnly`, `SameSite=Strict`, path `/api/auth` và `Max-Age` đến hạn tuyệt đối. Logout xóa với cùng scope và thuộc tính. Mọi POST yêu cầu Origin cùng chuỗi cấu hình. Đây là kiểm tra CSRF phía server, thêm vào cookie SameSite. API không mở CORS. Trình duyệt giữ access token trong bộ nhớ. JWT tránh URL và refresh token tránh JavaScript storage. XSS cùng origin vẫn có thể thao tác thay người dùng.

| Cấu hình | Mặc định và giới hạn |
| --- | --- |
| `AUTH_ENABLED` | `false`. Khi bật, yêu cầu DB đã migrate |
| `JWT_SECRET` | Bắt buộc, 32–64 byte ngẫu nhiên mã hóa base64url |
| `JWT_ISSUER`, `JWT_AUDIENCE` | Bắt buộc, chuỗi định danh ASCII |
| `ACCESS_TOKEN_TTL_SECONDS` | 900, từ 30 đến 900 |
| `REFRESH_TOKEN_TTL_SECONDS` | 604800, từ TTL access đến 604800 |
| `ARGON2_MEMORY_KIB`, `ARGON2_TIME_COST` | 19456 và 2, giới hạn 65536 KiB và 4 vòng |
| `ARGON2_PARALLELISM` | 1 |
| `AUTH_HASH_CONCURRENCY`, `AUTH_HASH_QUEUE_MAX` | 2 và 8, tối đa 4 và 32 |
| `AUTH_ALLOWED_ORIGIN`, `AUTH_COOKIE_SECURE` | Origin bắt buộc. Secure mặc định true |
| `AUTH_LOGIN_IDENTIFIER_LIMIT`, `AUTH_LOGIN_IP_LIMIT` | 5 và 30 trong 5 phút |
| `AUTH_REGISTER_IP_LIMIT` | 5 trong 15 phút |
| `AUTH_REFRESH_SESSION_LIMIT` | 30 trong 1 phút. Thêm trần 120 refresh/IP/phút |

HTTP giới hạn header và JSON mỗi loại 8 KiB, deadline handler 10 giây và 32 công việc đã tiếp nhận. Node áp dụng ngưỡng header và thời hạn đọc request 10 giây cho listener chung trước cả WebSocket upgrade khi bật auth. DB giữ pool 4, queue 8, timeout kết nối 2 giây, idle 10 giây, statement 5 giây. PostgreSQL local giữ TLS DB tắt theo nền Phase 3.1. Triển khai DB từ xa cần cấu hình vận chuyển bảo mật ở pha vận hành. Các phép đo và phản hồi phân biệt `DB_BUSY` với lỗi khả dụng. Disconnect hoặc deadline bỏ việc đang chờ hash. Argon2 native đang chạy không hủy được. Native job giữ slot tới khi xong và request đã hủy không bắt đầu thao tác kế tiếp. Một lần ghi DB đã gửi có thể commit dù client ngắt kết nối.

Rate limit có ba map, mỗi map tối đa 4.096 khóa. Cửa sổ bắt đầu theo monotonic clock, key hết hạn được dọn theo lượt, key mới bị từ chối khi đầy. Login giữ chỗ trước khi verify để nhiều request song song không vượt quota. Login hợp lệ trả lại chỗ đã giữ. IPv4-mapped IPv6 gộp với IPv4; IPv6 thuần giới hạn theo địa chỉ đầy đủ. Server dùng địa chỉ peer trên socket và bỏ qua `X-Forwarded-For`. Sau proxy loopback, hạn mức IP sẽ gộp ở địa chỉ proxy. Rate limit mất trạng thái khi restart, không chia sẻ giữa tiến trình và không tạo khóa tài khoản vĩnh viễn.

Log vận hành ghi mã lỗi HTTP 5xx và request ID ngẫu nhiên ra stderr. Cấu hình lưu giữ theo môi trường chạy. Phase này chưa có audit log bền vững cho các lần đăng ký, login, logout hoặc rate limit. Log ứng dụng tránh body, header auth, cookie, token, hash và URL DB. Phản hồi duplicate `409` có thể giúp đoán sự tồn tại của một định danh khi kiểm từng trường. Login dùng lỗi chung và băm dummy để giảm khác biệt quan sát được.

## Kiểm thử và bước tiếp theo

Chạy `npm run typecheck`, `npm run build`, `npm test`, `npm run test:db` và `npm run benchmark:auth`. DB suite yêu cầu `TEST_DATABASE_URL` trỏ tới PostgreSQL local thử nghiệm. Mỗi lượt tạo schema ngẫu nhiên và dọn schema đó. Auth suite chạy nối tiếp foundation vì migration giữ advisory lock cấp database. [Hợp đồng HTTP](AUTHENTICATION_API.md) · [Báo cáo xác minh](../benchmarks/AUTHENTICATION.md)

Phase 3.3 cần thiết kế admission WebSocket dùng danh tính đã xác thực, gắn socket với account/session và định nghĩa cơ chế thu hồi khi socket còn mở. Cần giữ bước kiểm quyền sở hữu nhân vật và versioned persistence tại biên phù hợp của các pha sau. Logout HTTP hiện áp dụng cho phiên PostgreSQL. Giao thức và vòng đời socket guest thuộc Phase 2.
