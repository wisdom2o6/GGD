# Phase 3.3 · WebSocket xác thực

Phần này ghi vòng đời Phase 3.3. API JOIN theo Character ID được thêm ở Phase 3.4 và Phase 3.5B bổ sung resume cùng entity qua JOIN. AUTH, renewal, logout, batch recheck và lease tiếp tục được dùng. [Giao thức hiện hành](../NETWORK_PROTOCOL.md) · [Entity resume](CHARACTER_RESUME.md)

Khi `AUTH_ENABLED=true`, chỉ kết nối đã xác minh JWT, phiên PostgreSQL, account active và đồng bộ đầu mới được gửi input. `GameServer.ts` điều phối transport, slot và vòng đời Player. `src/server/auth/gameplay.ts` quản lý trạng thái socket, phiên, lease và ánh xạ controller. HTTP và WebSocket dùng chung `AuthService`, bộ xác minh JWT và pool PostgreSQL. Runtime Player giữ UUID độc lập với account và session. Account ID, session ID và JWT không xuất hiện trong welcome, snapshot hoặc thông báo lỗi.

## Transport và tương thích

| Chế độ | Endpoint | Subprotocol | Snapshot |
| --- | --- | --- | --- |
| Guest dev | Endpoint WebSocket Phase 2 | `ggd-pvp-v1` hoặc `ggd-pvp-v1-compact-1` | Legacy hoặc compact như trước |
| Auth | `/play` | `ggd-auth-v1-legacy` | Legacy JSON v1 |
| Auth | `/play` | `ggd-auth-v1-compact-1` | Compact s1 |

Client auth được phép đề nghị cả hai subprotocol auth. Server ưu tiên compact. Hai transport auth hỗ trợ PvE/PvP, với chế độ do `welcome.combatMode` xác định. Guest-only client bị từ chối upgrade khi auth bật. Client auth chỉ gửi JWT sau khi xác nhận server đã chọn subprotocol auth.

Origin phải khớp chính xác với `AUTH_ALLOWED_ORIGIN`, kể cả scheme, host và port. Origin thiếu hoặc sai nhận 403. Path khác `/play` và URL có query nhận 404 sau khi qua bước Origin. Thiếu subprotocol auth nhận 426. Kết nối đặt sau reverse proxy HTTPS/WSS cùng origin, backend bind loopback. Bản loopback dùng ngoài HTTPS theo chính sách cấu hình hiện hành. Server bỏ qua forwarded headers. Refresh cookie vẫn ở path `/api/auth`. JWT chỉ đi qua JSON control frame của WSS và header bearer HTTP.

Khi auth tắt, guest dev khởi động được khi PostgreSQL vắng mặt. Offline độc lập với cả HTTP và WebSocket.

## Frames và giới hạn

Các frame JSON có `version: 1`.

| Hướng | Type | Trường thêm | Hành vi |
| --- | --- | --- | --- |
| Client → server | `auth` | `accessToken` | Xác minh chữ ký, claims và phiên trước khi được JOIN |
| Server → client | `auth_result` | `expiresInMs` | Xác nhận quyền còn hạn, chưa tạo Player |
| Client → server | `join` | Theo v1 | Claim một controller cho account và spawn UUID |
| Server → client | `initial_sync` | `tick`, `syncId` | Đi ngay sau full snapshot đầu, xác định frame cần ACK |
| Client → server | `sync_ack` | `tick`, `syncId` | Mở input gate nếu cả hai giá trị khớp |
| Client → server | `auth_renew` | `accessToken` | Đề nghị JWT mới cho chính account và session hiện tại |
| Server → client | `auth_renew_result` | `expiresInMs` | Cập nhật hạn xác thực trên cùng Player |
| Server → client | `auth_expired`, `auth_revoked` | — | Phiên hết hạn hoặc mất quyền. Server thu hồi controller và đóng socket |

Các lỗi trạng thái dùng frame `error` v1. `AUTH_REQUIRED` chặn join trước AUTH, `AUTH_JOIN_REQUIRED` chặn input trước join, `SYNC_REQUIRED` chặn input trước ACK, `INVALID_SYNC` chặn ACK sai, `AUTH_PENDING` từ chối thao tác xác thực chồng lên thao tác đang trong tiến trình. Token invalid, expired hoặc revoked đóng với `4401`. Quá tải admission, controller trùng và lỗi DB làm lease hết hạn đóng với `1013`. Renewal bị quá tải hoặc lỗi tạm trả lỗi, và hạn trước đó tiếp tục áp dụng. `AUTH_STALE` từ chối token có `exp` cũ hơn hoặc bằng hạn JWT hiện tại. Message quá lớn đóng với `1009`.

Giới hạn giữ 64 slot gồm cả pending, 72 WebSocket transports, 60 frame/s với burst 90 và projected backlog 64 KiB. Frame gameplay tối đa 1 KiB. Frame auth tối đa 2.304 byte và JWT tối đa 2.048 ký tự ASCII. Một AUTH hoặc renewal đang xử lý trên mỗi socket. AUTH mới có giới hạn 96 lượt trong cửa sổ một giây theo tiến trình. Renewal mới tối đa một lần/giây trên mỗi socket. Tối đa bốn công việc WS đồng thời, tính cả batch revalidation. Công việc WS dư bị từ chối thay vì tích thêm hàng đợi riêng. Pool DB vẫn mặc định 4 kết nối và queue 8, dùng chung với HTTP.

## Trình tự kết nối và đồng bộ

```mermaid
sequenceDiagram
    participant C as Client
    participant W as WebSocket
    participant D as PostgreSQL
    C->>W: Upgrade /play với Origin và auth subprotocol
    C->>W: auth với Access Token
    W->>D: Kiểm account và session
    D-->>W: Session active và expiry
    W-->>C: auth_result
    C->>W: join
    W->>W: Claim account, spawn Player UUID
    W-->>C: welcome và full snapshot đầu
    W-->>C: initial_sync với tick và syncId
    C->>W: sync_ack cùng tick và syncId
    C->>W: input theo v1
```

```mermaid
stateDiagram-v2
    [*] --> CONNECTED
    CONNECTED --> AUTH_PENDING: auth
    AUTH_PENDING --> AUTHENTICATED: JWT và DB hợp lệ
    AUTHENTICATED --> INITIAL_SYNC: join và claim controller
    INITIAL_SYNC --> IN_WORLD: ACK khớp snapshot đầu
    IN_WORLD --> IN_WORLD: renewal hợp lệ
    CONNECTED --> CLOSING: timeout hoặc ngắt kết nối
    AUTH_PENDING --> CLOSING: lỗi, timeout hoặc logout
    AUTHENTICATED --> CLOSING: mất quyền hoặc timeout
    INITIAL_SYNC --> CLOSING: mất quyền hoặc timeout
    IN_WORLD --> CLOSING: expiry, logout hoặc lease hết hạn
    CLOSING --> CLOSED
    CLOSED --> [*]
```

Toàn bộ thời gian từ upgrade đến ACK mặc định 5 giây. JOIN kiểm quyền cục bộ rồi claim controller và spawn trong cùng lượt event loop. Prototype chỉ cho một controller đang hoạt động mỗi account, kể cả account có nhiều phiên HTTP. Kết nối mới nhận lỗi khi controller cũ đang giữ quyền. Server chỉ chấp nhận ACK sau khi đã gửi snapshot và challenge phù hợp trên đúng socket. ACK là bằng chứng client nhận challenge, còn mọi vị trí, HP và hành động vẫn do máy chủ xác định. Sau ACK, input đi qua parser và deduplication Phase 2. Game tick 60 Hz, snapshot 20 Hz, input 30 Hz và interpolation mặc định 100 ms.

## Hạn quyền và renewal

Runtime giữ account/session ID, hạn JWT, hạn tuyệt đối của phiên, lease deadline và mốc kiểm kế tiếp. Context giữ hạn wall clock và monotonic deadline để tránh kéo dài quyền khi đồng hồ máy lùi. Mỗi input và snapshot fan-out kiểm hạn cục bộ. Scheduler loại controller hết hạn trước bước mô phỏng tiếp theo để queued input và projectile của Player cũ được dọn qua cùng vòng đời despawn. Scheduler không thực hiện SQL hoặc work JWT trong tick.

```mermaid
sequenceDiagram
    participant C as AuthClient và NetworkClient
    participant H as HTTP
    participant W as WebSocket
    participant D as PostgreSQL
    C->>H: POST refresh với cookie HttpOnly
    H-->>C: JWT mới và cookie đã xoay
    C->>W: auth_renew với JWT mới
    W->>D: Xác thực cùng account/session
    D-->>W: Session active
    W-->>C: auth_renew_result trên cùng Player
```

Renewal có deadline tối đa 5 giây và không thể phục hồi controller đã mất hạn trong lúc chờ DB. Identity khác account/session bị từ chối. Renewal hợp lệ cập nhật context xác thực và giữ nguyên Player, vị trí, HP, cooldown, action sequence và projectile. Server không giữ JWT sau khi xác minh. Tác vụ async đang chờ giữ tham số credential cho tới lúc xử lý xong.

`AuthClient` giữ access token trong bộ nhớ, serialize refresh trong context và dùng Web Locks theo origin khi browser hỗ trợ để điều phối thao tác cookie giữa tab. Một lần refresh bị lỗi xác thực hoặc mất phản hồi đưa client tới trạng thái cần đăng nhập. Client renewal sớm tối đa khoảng 60 giây với JWT cấu hình thông thường, điều chỉnh theo TTL ngắn và có jitter. Một JWT mới có thể được gửi lại tối đa ba lần qua WS khi dịch vụ bận, trong hạn cấp quyền hiện tại. Lệnh retry WS không tạo thêm HTTP refresh. Nếu cookie cũ đã mất hiệu lực, đăng nhập lại. Phase 3.3 cung cấp module cùng nối dây vào client chính để dùng sau login. UI tài khoản đầy đủ thuộc pha sau.

## Logout và thay đổi ngoài tiến trình

```mermaid
sequenceDiagram
    participant C as Client
    participant H as HTTP logout
    participant D as PostgreSQL
    participant W as Runtime registry
    C->>H: POST logout với bearer
    H->>D: Thu hồi auth session
    D-->>H: Commit
    H->>W: Thông báo session ID đã thu hồi
    W->>W: Vô hiệu controller, dọn Player và queued input
    W-->>C: auth_revoked và close
    H-->>C: 204 và xóa cookie
```

Logout đóng tất cả kết nối đã bind cùng session, kể cả kết nối đang chờ AUTH. Callback mở sau commit và kết thúc xóa controller trong cùng lượt xử lý trước HTTP 204. Phiên khác của account giữ quyền. Nếu client đã ngắt HTTP trước khi nhận response nhưng revocation đã commit, callback vẫn chạy.

```mermaid
sequenceDiagram
    participant T as Timer riêng
    participant W as Registry
    participant D as PostgreSQL
    T->>W: Chọn các context tới hạn
    W->>D: Một query batch (session ID, account ID)
    alt Còn active
        D-->>W: Danh sách session và hạn
        W->>W: Gia hạn lease context còn hiện hành
    else Session thiếu, revoked hoặc account inactive
        D-->>W: Session vắng mặt trong kết quả
        W->>W: Thu hồi và đóng socket
    else PostgreSQL lỗi
        D--xW: Query lỗi
        W->>W: Giữ deadline cũ, retry có giới hạn
    end
```

Context lấy mốc check tiếp theo sau khoảng 4–5 giây, cộng độ phân giải scheduler 250 ms và thời gian DB. Mỗi truy vấn dùng danh sách cặp session/account tới hạn, tối đa 64 cặp. Một batch đang chạy tại một thời điểm. Lease cứng 10 giây tính từ khi bắt đầu lần đọc thành công gần nhất. DB lỗi hoặc quá tải không gia hạn lease. AUTH và renewal thiếu kết quả DB hợp lệ bị từ chối. Kết quả của batch cũ chỉ áp dụng cho đúng context đã chụp lúc bắt đầu. Phát hiện thu hồi ngoài tiến trình thường ở lần check kế tiếp và quyền cũ bị cắt khi hết lease, kể cả DB vẫn chưa trả lời. Giới hạn phụ thuộc event loop được lập lịch, và kiểm tra cục bộ chặn input khi callback timer đến trễ. Driver đặt deadline nhận phản hồi bằng statement timeout cộng một giây để pool có thể đóng khi transport không chuyển tiếp phản hồi.

## Async và reconnect

```mermaid
sequenceDiagram
    participant C as Socket cũ
    participant W as Registry
    participant D as PostgreSQL
    C->>W: auth
    W->>D: Query async
    C--xW: Disconnect
    W->>W: Xóa entry và slot theo socket
    D-->>W: Query cũ trả về
    W->>W: Bỏ kết quả vì identity của entry đã mất
```

JWT được kiểm trước khi query. Session ID của AUTH đang chờ được gắn vào entry trước query để callback logout có thể vô hiệu kết quả đang bay. Logout đến trước lúc biết session ID sẽ được phản ánh trong query tiếp theo. Async completion đối chiếu entry, trạng thái socket, context và deadline. Cleanup chỉ giải phóng owner nếu owner map vẫn trỏ đúng socket. Cơ chế này áp dụng cả khi shutdown, renewal và batch đang chạy. Một query đã gửi giữ chỗ trong ngân sách cho đến khi hoàn tất hoặc driver báo timeout, kể cả khi socket đã đóng.

```mermaid
sequenceDiagram
    participant C as Client
    participant H as HTTP
    participant W as WebSocket mới
    C->>C: Dọn input queue và dữ liệu hiển thị cũ
    opt JWT gần hết hạn
        C->>H: Refresh bằng cookie
        H-->>C: JWT mới
    end
    C->>W: Upgrade và AUTH lại
    C->>W: JOIN
    W-->>C: UUID mới, welcome, full snapshot và sync challenge
    C->>W: ACK rồi bắt đầu seq mới
```

Client auth dùng backoff có jitter và tối đa sáu lượt retry liên tiếp cho lỗi tạm. Logout, expiry và lỗi credential kết thúc retry và báo cần đăng nhập. Reconnect vẫn tạo Player tạm mới. Đóng hoặc mất quyền vẫn despawn ngay theo Phase 2. BR58 và các phần persistent-character của FR12, BR10, BR12, BR56, BR59 và BR60 tiếp tục ở các pha character/persistence. [Kết quả kiểm thử và benchmark](../benchmarks/AUTHENTICATED_WEBSOCKET.md)
