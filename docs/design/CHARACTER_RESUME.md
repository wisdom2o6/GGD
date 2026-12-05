# Phase 3.5B · Giữ entity khi mất kết nối và nối lại

## Chính sách phát triển

Đây là chính sách kỹ thuật tạm đang chờ duyệt sản phẩm. Mặc định grace cơ bản 15.000 ms, giới hạn cứng 30.000 ms tính từ lần mất controller bắt đầu đợt giữ, và quiet period 5.000 ms. `CHARACTER_GRACE_MS`, `CHARACTER_COMBAT_LIMIT_MS` và `CHARACTER_COMBAT_QUIET_MS` chỉnh được ở backend. Giá trị phải nguyên dương, grace và quiet period tối đa bằng hard limit, hard limit tối đa 60.000 ms. Deadline admission vẫn 5.000 ms.

Server dùng đồng hồ monotonic. Điểm hết hạn là giá trị nhỏ hơn giữa `lostAt + hardLimit` và giá trị lớn hơn của `lostAt + grace` hoặc `lastDamageAt + quiet`. Chỉ sát thương dương do server xác nhận mà Player nhận hoặc gây ra mới ghi nhận activity. Đòn hụt, né, parry thành công với 0 sát thương và hành động client tự báo không gia hạn. Hết hạn xảy ra khi `now >= deadline`. Server kiểm ở vòng lập lịch và trước reserve hoặc ACK. Liên hệ đến sau deadline giữ nguyên kết quả đã mô phỏng và không gia hạn.

Rebind thất bại hoặc socket đóng trước ACK giữ nguyên `lostAt`. ACK thành công gắn controller mới. Muốn bắt đầu một đợt grace mới, controller đó phải hoạt động liên tục ít nhất một kỳ grace cơ bản. Nếu ngắt lại sớm hơn, dùng deadline của đợt cũ. Controller đã ACK có thể tiếp tục chơi qua deadline cũ khi socket còn hợp lệ.

## Vòng đời

Account ID và Character ID giữ quyền sở hữu entity. UUID Player giữ danh tính runtime và các quan hệ trong world. Auth session và socket được xác minh lại khi kết nối mới. Mỗi reserve cấp một đối tượng controller mới dùng làm thế hệ. Persistence owner, version DB và dirty revision ở vòng đời riêng và tồn tại suốt thời gian giữ entity.

```mermaid
stateDiagram-v2
    [*] --> Loading
    Loading --> InitialSync: Fresh có quyền và có chỗ
    InitialSync --> Active: ACK khớp
    InitialSync --> Despawned: Mất quyền trước ACK đầu
    Active --> Grace: Controller mất quyền
    Grace --> Rebinding: AUTH và JOIN đã kiểm PostgreSQL
    Rebinding --> Active: ACK mới trước deadline
    Rebinding --> Grace: Bỏ reserve khi còn hạn
    Grace --> Despawned: Tới deadline
    Rebinding --> Despawned: Tới deadline
    Despawned --> Finalizing: Write trước đó còn chạy
    Finalizing --> [*]: Write đã giải quyết
```

Rớt kết nối, đóng tab, heartbeat timeout, backpressure, logout, JWT hết hạn, phiên bị revoke, account inactive và lease hết hạn đều thu hồi controller. Logout thực hiện thu hồi ngay sau commit và trước trả 204. Các nguyên nhân mạng và xác thực khác dùng lần xử lý close hoặc lần kiểm deadline/revalidation tương ứng. Entity giữ trong RAM tiếp tục mô phỏng và có thể autosave sau ACK đầu tiên. Trước ACK fresh đầu tiên, socket mất quyền sẽ dọn entity. Shutdown chụp projection đủ điều kiện của cả entity đang hoạt động lẫn entity retained và drain theo deadline chung. [Finalization](CHARACTER_FINALIZATION.md)

Khi mất controller, server bỏ input vector và các action chưa chạy, kể cả buffer trên Player. Quán tính, Z, gravity, dash/parry đã bắt đầu, trạng thái startup/active/recovery, cooldown, stagger/knockback và phi kiếm đã tạo tiếp tục theo luật hiện hành. Attack hoặc cast đã bắt đầu vẫn có thể trúng hoặc phóng phi kiếm theo lịch server. Defeat và auto-respawn giữ nguyên, kể cả khi client đang đợi ACK. Chỉ khi entity bị despawn mới dọn phi kiếm còn sở hữu.

## Nối lại và fencing

```mermaid
sequenceDiagram
    participant C as Socket mới
    participant A as Registry và Auth
    participant D as PostgreSQL
    participant W as GameWorld
    C->>A: AUTH rồi JOIN characterId
    A->>D: Kiểm session, account, chủ sở hữu và map
    D-->>A: Kết quả quyền
    A->>A: Kiểm socket, lease, deadline và thế hệ
    A->>W: Reserve controller mới, reset seq của controller
    A-->>C: WELCOME admission=resumed và cùng UUID
    A-->>C: Full snapshot hiện tại và initial_sync
    C->>A: sync_ack mới
    A->>W: Mở input từ socket mới
```

Resume dùng đọc MVCC, nên không chờ khóa X/Y của autosave đang ghi cùng entity. Không có bước chép HP, tọa độ, cooldown hoặc version từ DB vào entity còn sống. Fresh load dùng pipeline khóa hàng và đọc vị trí của 3.5A. Cả hai dùng subprotocol và codec hiện có. `WELCOME.admission` có giá trị `fresh` hoặc `resumed`; client cũ có thể bỏ qua trường tùy chọn.

Phiên mới của cùng account được resume nếu hợp lệ. Socket đang được controller khác dùng nhận `CONTROLLER_EXISTS`. JOIN nhắm vào entity đã mất trong lúc lookup nhận `CHARACTER_RETENTION_EXPIRED` 1013 rồi thử lại. Sau khi entity đã hết hạn, JOIN mới khởi tạo fresh nếu quyền và capacity cho phép. `CHARACTER_SAVE_PENDING` 1013 vẫn bảo vệ lượt ghi cuối đang giải quyết khi fresh load. Sai chủ nhận `CHARACTER_NOT_FOUND`. Auth hết hạn hoặc bị thu hồi trả luồng yêu cầu đăng nhập lại. Phản hồi tạm giữ backoff hữu hạn.

Lookup chụp entity và thế hệ hiện tại. Khi SQL trả về, registry kiểm lại context, socket, deadline, bản ghi entity và thế hệ reserve. Cleanup chỉ thu hồi binding nếu đối tượng controller đang trỏ tới chính socket đó. Input/ACK từ socket cũ không đi qua registry mới. Seq, action ID và presentation buffers khởi đầu lại theo controller mới. Snapshot ban đầu dùng baseline hiện tại và lọc event trước tick JOIN. Full sync không phát lại thao tác cũ.

## Sức chứa và autosave

Ba giới hạn độc lập là 72 transport, 64 slot admission và 64 Player. Entity detached giữ một slot world và chặn character khác của cùng account cho đến khi hết hạn. Resume dùng slot world hiện có và một slot admission mới. Một lookup chưa cấp entity chỉ giữ slot admission. Reserve và spawn mới thực hiện đồng bộ sau lookup, trong cùng lượt xử lý JavaScript. Registry không thêm timer riêng theo entity.

Loop 60 Hz, snapshot 20 Hz, input định kỳ 30 Hz và nội suy 100 ms được giữ. Send projected backlog vẫn 64 KiB theo từng socket. JWT/SQL chạy ngoài simulation và fan-out. Pool PostgreSQL giữ 4 connection với 8 lượt đợi, tối đa bốn job auth WebSocket, revalidation khoảng 4–5 giây và lease cứng 10 giây.

Entity detached vẫn theo dõi dirty X/Y và autosave theo kỳ 30 giây với cùng persistence owner. Hai job, hàng đợi 64 mục, CAS, coalescing, foreground-aware dispatch và backoff cũ vẫn áp dụng. Sau despawn, projection X/Y được freeze và ưu tiên final save. Giới hạn 64 owner tính cả active, retained và finalizing. CAS conflict và COMMIT không rõ kết quả vẫn khóa quyền ghi của thế hệ đó. Resume cùng entity giữ nguyên trạng thái quarantine nếu đã có.

Kiểm thử 3.5D tách ba trạng thái bằng 64 entity retained, 64 owner finalizing sau despawn và hai job thật. Cùng account resume trong grace vẫn dùng entity cũ. Sau despawn, JOIN bị chặn trong lúc 64 owner chưa giải quyết. Kết nối độc lập quan sát đúng một version mới cho mỗi fixture sau khi mở ghi. [Bằng chứng](../benchmarks/PERSISTENCE_ACCEPTANCE.md)

BR58 đạt trong cửa sổ được kiểm chứng. Hết quiet period sau grace hoặc hết giới hạn cứng cho phép entity biến mất. Fresh load và restart chỉ khôi phục X/Y đã commit và khởi tạo lại transient combat. Người chơi có thể thoát hệ quả về sau qua những biên đó. [Bằng chứng resume](../benchmarks/CHARACTER_RESUME.md) · [Bằng chứng finalization](../benchmarks/CHARACTER_FINALIZATION.md)
