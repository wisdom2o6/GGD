# API xác thực Phase 3.2

Base path `/api/auth`. Bật `AUTH_ENABLED=true` trên máy chủ đã chạy migration. Bản dev phục vụ API qua Vite proxy cùng origin. Bản HTTPS dùng reverse proxy cùng origin.

Mỗi POST bắt buộc có `Origin` khớp tuyệt đối với `AUTH_ALLOWED_ORIGIN`. Trình duyệt tự gửi header khi dùng `fetch` cùng origin. CLI cần gắn header này. Hai POST nhận JSON dùng UTF-8, tối đa 8 KiB. Refresh và logout gửi body rỗng. Phản hồi có `Cache-Control: no-store` và `X-Request-Id`. Ví dụ dưới đây sử dụng giá trị minh họa.

| Endpoint | Thông tin xác thực | Thành công |
| --- | --- | --- |
| `POST /register` | Origin, JSON | `201` và account ID, username |
| `POST /login` | Origin, JSON | `200`, access token và `Set-Cookie` |
| `GET /session` | `Authorization: Bearer <accessToken>` | `200` và thông tin phiên tối thiểu |
| `POST /refresh` | Origin, refresh cookie | `200`, access token mới và cookie đã xoay |
| `POST /logout` | Origin, access token còn hạn | `204`, thu hồi phiên của token và xóa cookie |

## Đăng ký

```http
POST /api/auth/register
Origin: http://localhost:5173
Content-Type: application/json

{"username":"Aether_42","email":"Aether42@example.test","password":"dùng một cụm từ dài 🦊","confirmPassword":"dùng một cụm từ dài 🦊"}
```

```json
{"accountId":"813bc0a5-15ee-46f6-9ce9-341c7133aee0","username":"aether_42"}
```

Mật khẩu xác nhận khớp từng ký tự. Đăng ký thành công chỉ tạo tài khoản. Đăng nhập là yêu cầu kế tiếp.

## Đăng nhập

```http
POST /api/auth/login
Origin: http://localhost:5173
Content-Type: application/json

{"identifier":"AETHER42@example.test","password":"dùng một cụm từ dài 🦊"}
```

```json
{"accessToken":"<JWT>","tokenType":"Bearer","expiresIn":900}
```

Cấu hình HTTPS trả `Set-Cookie: ggd_refresh=<session UUID>.<random secret>; Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age=<giây còn lại>; Secure`. Trình duyệt giữ access token trong bộ nhớ và để cookie jar lưu refresh token.

## Kiểm tra phiên

```http
GET /api/auth/session
Authorization: Bearer <JWT>
```

```json
{"accountId":"813bc0a5-15ee-46f6-9ce9-341c7133aee0","username":"aether_42","expiresAt":"2026-12-12T00:00:00.000Z"}
```

`expiresAt` là hạn tuyệt đối của phiên PostgreSQL. `expiresIn` ở login/refresh là thời hạn còn lại của JWT, tính bằng giây và tối đa 900 theo mặc định.

## Làm mới và đăng xuất

```http
POST /api/auth/refresh
Origin: http://localhost:5173
Cookie: ggd_refresh=<session UUID>.<random secret>
```

Refresh trả JSON cùng cấu trúc với login và thay cookie. Chỉ thực hiện một refresh tại một thời điểm cho mỗi phiên, kể cả khi điều phối nhiều tab. Nếu máy chủ đã commit nhưng client vẫn giữ cookie cũ, đăng nhập lại để tạo phiên mới. Access token cũ còn hiệu lực tới hạn nếu phiên vẫn active.

```http
POST /api/auth/logout
Origin: http://localhost:5173
Authorization: Bearer <JWT>
```

Logout trả `204` với cookie cùng tên, cùng path và `Max-Age=0`. Gửi lại cùng bearer khi JWT vẫn còn hạn nhận `204` và giữ nguyên thời điểm thu hồi. Nếu JWT đã hết hạn, refresh một lần rồi dùng JWT mới cho logout. Trong cuộc đua với refresh, bearer liên kết logout với đúng session dù cookie vừa xoay.

## Lỗi

```json
{"error":"INVALID_CREDENTIALS","requestId":"c55d0dac-bafb-4060-b2a9-0ae4bb131a60"}
```

| HTTP | Mã | Điều kiện |
| --- | --- | --- |
| 400 | `INVALID_JSON`, `INVALID_FIELDS` | JSON sai, UTF-8 sai, tên trường hoặc giá trị sai |
| 401 | `INVALID_CREDENTIALS` | Login sai mật khẩu, tài khoản vắng mặt hoặc bị vô hiệu hóa |
| 401 | `UNAUTHORIZED` | Credential vắng mặt, sai, hết hạn hoặc phiên thiếu quyền |
| 403 | `INVALID_ORIGIN` | POST thiếu Origin hoặc Origin sai |
| 404 | `NOT_FOUND` | Đường dẫn trong namespace xác thực chưa khai báo |
| 405 | `METHOD_NOT_ALLOWED` | Sai method. Header `Allow` ghi method hợp lệ |
| 408 | `REQUEST_TIMEOUT` | Quá hạn của handler. Node có thể tự đóng hoặc trả 408 sớm khi header/body quá hạn |
| 409 | `ACCOUNT_CONFLICT` | Trùng định danh đăng ký. Phản hồi dùng cùng mã cho cả username và email |
| 413 | `BODY_TOO_LARGE` | Quá 8 KiB hoặc gửi body tới route yêu cầu body rỗng |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Thiếu kiểu JSON UTF-8 phù hợp hoặc có content encoding |
| 429 | `RATE_LIMITED` | Vượt cửa sổ hoặc bộ nhớ khóa đã đầy |
| 503 | `AUTH_HTTP_BUSY`, `AUTH_HASH_BUSY`, `DB_BUSY`, `DATABASE_UNAVAILABLE` | Tầng HTTP, hashing hoặc DB từ chối tiếp nhận hay lỗi |
| 500 | `AUTH_INTERNAL` | Lỗi máy chủ không phân loại |

429 và 503 có `Retry-After`. 401 ở `/session` có `WWW-Authenticate: Bearer`. Lỗi mức parser HTTP có thể xuất hiện trước khi tạo request ID.

## Trình tự

### Đăng ký

```mermaid
sequenceDiagram
    participant C as Client
    participant H as API
    participant A as Argon2id
    participant D as PostgreSQL
    C->>H: POST register
    H->>H: Origin, rate limit và validate JSON
    H->>A: Băm async với salt mới
    A-->>H: PHC hash
    H->>D: INSERT account với ràng buộc UNIQUE
    D-->>H: Account hoặc unique violation
    H-->>C: 201 hoặc 409
```

### Đăng nhập

```mermaid
sequenceDiagram
    participant C as Client
    participant H as API
    participant A as Argon2id
    participant D as PostgreSQL
    C->>H: POST login với identifier
    H->>D: Tra username hoặc email canonical
    D-->>H: Account hoặc rỗng
    H->>A: Verify hash account hoặc dummy hash
    A-->>H: Kết quả
    alt Credential hợp lệ
        H->>D: Khóa account active, thêm session và commit
        H-->>C: 200 JWT và HttpOnly cookie
    else Xác thực thất bại
        H-->>C: 401 INVALID_CREDENTIALS
    end
```

### Refresh

```mermaid
sequenceDiagram
    participant C as Client
    participant H as API
    participant D as PostgreSQL
    C->>H: POST refresh với Origin và cookie
    H->>D: Khóa account active rồi khóa session
    H->>D: Kiểm tra expiry, revocation và đổi digest có điều kiện
    alt Digest hiện tại hợp lệ
        D-->>H: Commit với cùng expiry
        H-->>C: 200 JWT và cookie mới
    else Phiên sai hoặc cookie cũ
        H-->>C: 401 UNAUTHORIZED
    end
```

### Logout

```mermaid
sequenceDiagram
    participant C as Client
    participant H as API
    participant D as PostgreSQL
    C->>H: POST logout với Origin và bearer
    H->>H: Xác minh JWT và trích sub, sid
    H->>D: Thu hồi phiên sub/sid, giữ timestamp nếu đã thu hồi
    D-->>H: Hoàn tất cập nhật
    H-->>C: 204, Set-Cookie Max-Age=0
```

### Truy cập endpoint bảo vệ

```mermaid
sequenceDiagram
    participant C as Client
    participant H as Guard HTTP
    participant D as PostgreSQL
    C->>H: GET session với bearer
    H->>H: Kiểm chữ ký, issuer, audience, exp và claims
    H->>D: Kiểm sub/sid, expiry, revocation và account active
    alt Phiên hợp lệ
        D-->>H: Account ID, username và hạn phiên
        H-->>C: 200 thông tin phiên
    else Phiên sai hoặc PostgreSQL lỗi
        H-->>C: 401 hoặc 503
    end
```
