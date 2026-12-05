# Nạp và lưu vị trí nhân vật Phase 3.5A

## Phạm vi dữ liệu

PostgreSQL tiếp tục dùng bảy bảng, 51 cột nghiệp vụ và sáu migration. `CharacterService` nạp ID nhân vật, account, map, version, tọa độ, level, kinh nghiệm, realm, tầng và base stats. Kinh nghiệm và crit giữ dạng chuỗi thập phân. Các thuộc tính gốc phục vụ xác minh và đọc dữ liệu. Profile tạo nhân vật vẫn là `CHARACTER_PROFILE=development` và chờ duyệt chỉ số sản phẩm.

Projection ghi là bản bất biến gồm Character ID, account ID, map ID, X/Y, expected version, dirty revision và thế hệ ghi. SQL cập nhật `saved_x`, `saved_y`, `updated_at` và tăng `version`. Dirty revision và thế hệ ghi dùng trong RAM. UUID runtime, socket, thông tin xác thực, HP/MP hiện tại, Z, vận tốc, dash, parry, combo, cooldown, knockback, stagger, projectile, event và sequence vẫn thuộc vòng đời runtime. Level, XP, cảnh giới và base stats giữ nguyên qua autosave.

## Nạp vị trí

JOIN giữ AUTH, kiểm quyền, deadline và ACK của Phase 3.4. Transaction khóa chia sẻ hàng nhân vật theo account trước khi đọc snapshot dữ liệu và phiên mới nhất. Hệ phái, stats và tầng realm phải hợp lệ. Cổng này hỗ trợ map active có mã `COMBAT_ARENA`, loại `ARENA` và kích thước 1280 × 720. Map khác, map inactive hoặc dữ liệu bắt buộc sai trả `CHARACTER_UNAVAILABLE`.

Gameplay dùng tâm nhân vật nằm trong X [22, 1258], Y [22, 698], gồm biên. X/Y hữu hạn và trong miền trên được dùng trực tiếp. Tọa độ sai hoặc ngoài biên trên arena hợp lệ đưa Player về vị trí theo slot đã có và tăng bộ đếm fallback. Log fallback chỉ ghi lựa chọn vị trí, không ghi định danh. Vị trí fallback được đánh dấu dirty sau ACK để lần autosave theo lịch có thể sửa bản ghi.

```mermaid
sequenceDiagram
    participant C as Client
    participant S as GameServer
    participant D as PostgreSQL
    C->>S: AUTH, JOIN với Character ID
    S->>D: Khóa hàng theo account, đọc quyền và projection
    D-->>S: X/Y, version, map, chỉ số và phiên
    S->>S: Kiểm context, deadline, quyền và thế hệ
    S->>S: Spawn ở X/Y hợp lệ hoặc vị trí theo slot
    S-->>C: WELCOME, snapshot, initial_sync
    C->>S: sync_ack
    S->>S: Bật input và lịch autosave
```

## Dirty state và hàng đợi ghi

Registry theo dõi X/Y authoritative sau bước mô phỏng bằng giá trị scalar và tăng dirty revision khi tọa độ đổi. I/O chỉ được gọi từ timer autosave. Toàn bộ tracking chỉ dùng cho nhân vật xác thực. Bộ lập lịch chạy mỗi 100 ms, kỳ ghi 30 giây. Lần đến hạn đầu phân bổ khoảng 15–30 giây theo slot. Dữ liệu đã có cùng X/Y được bỏ qua. Chọn vị trí theo slot khi respawn trong chiến đấu tiếp tục theo gameplay cũ.

Hàng đợi giữ tối đa một mục chờ mỗi character, tối đa 64 mục. Hai lớp ưu tiên dùng cùng queue, theo thứ tự chờ trong mỗi lớp. Autosave lấy X/Y mới nhất lúc dispatch. Final save dùng X/Y đã chụp tại despawn. Mỗi nhân vật có tối đa một job đang chạy, toàn scheduler tối đa hai job. Với cấu hình bốn connection, background dừng tiếp nhận ở hai operation, trong khi đường auth vẫn dùng ngân sách pool 4 connection và 8 lượt đợi hiện có. Scheduler kiểm tra giới hạn trước dispatch. Khi hết chỗ, mục chờ giữ nguyên vị trí và ngân sách retry đến deadline. DB vẫn bảo vệ giới hạn ở biên transaction bằng `DB_BUSY`.

Từ 3.5D, khi một job hoàn tất, slot của nó có thể nhận job đã xếp hàng ngay. Các lượt autosave mới đến hạn vẫn enqueue theo timer, các attempt vẫn kiểm deadline và cổng foreground trước khi gửi SQL. [Trace trước và sau](../benchmarks/PERSISTENCE_ACCEPTANCE.md)

```mermaid
flowchart TD
    A[ACK và đến hạn] --> B{Có X/Y chưa ghi?}
    B -->|Không| C[Bỏ qua kỳ này]
    B -->|Có| D[Đưa nhân vật vào FIFO]
    D --> E{Còn chỗ ghi và quyền còn hợp lệ?}
    E -->|Chưa có slot| D
    E -->|Entity hết hạn| H[Chuyển sang finalization]
    E -->|Có| F[Capture revision và version mới nhất]
    F --> G[Chạy transaction CAS nền]
```

```mermaid
sequenceDiagram
    participant W as Runtime
    participant S as Scheduler
    participant D as PostgreSQL
    W->>S: X/Y đổi, revision 8
    S->>D: Ghi revision 8 với version 3
    W->>S: X/Y mới, revision 9
    D-->>S: Commit version 4
    S->>S: Giữ revision 9 dirty
    S->>D: Kỳ kế tiếp ghi revision 9 với version 4
```

## CAS, retry và kết quả không rõ

CAS so Character ID, account ID, map ID và expected version. Nếu có writer đã đổi version, runtime hiện tại tiếp tục gameplay nhưng bị khóa ghi cho tới khi rời world và nạp lại. Hết ngân sách retry cũng khóa ghi của thế hệ đó. Các lỗi biết là xảy ra trước khi có COMMIT, ví dụ DB_BUSY, timeout câu UPDATE hoặc kết nối chưa sẵn sàng, được thử lại tối đa ba lần sau khoảng 1, 2 và 4 giây. Chuyển động mới cập nhật dữ liệu lần sau và giữ nguyên ngân sách retry.

Repository chạy UPDATE trong transaction tường minh. Nếu gửi COMMIT rồi mất xác nhận, scheduler ghi nhận `POSITION_COMMIT_UNKNOWN` và khóa ghi thế hệ hiện tại. Finalization có thể đọc với khóa hàng, kiểm version và X/Y tương đương. Lần nạp mới cũng lấy khóa chia sẻ trên cùng hàng, chờ giao dịch ghi nhả khóa rồi đọc dữ liệu đã chốt bằng statement sau. Nếu chạm timeout, admission thất bại tạm thời. [Quy tắc recovery](CHARACTER_FINALIZATION.md)

```mermaid
sequenceDiagram
    participant S as Scheduler
    participant D as PostgreSQL
    S->>D: UPDATE với expected version 3
    D-->>S: 0 hàng vì version hiện tại khác 3
    S->>S: Ghi nhận conflict, khóa thế hệ ghi cũ
    Note over S,D: Nạp lại qua authenticated JOIN mới
```

## Quyền ghi khi socket đóng

Account, Character ID, Runtime Player UUID, thế hệ controller, thế hệ persistence, dirty revision và DB version có vòng đời riêng. Từ Phase 3.5B, mất controller vào grace giữ nguyên persistence owner, kể cả dirty X/Y và lượt ghi đang chạy. Resume dùng đọc MVCC để kiểm quyền và giữ nguyên version runtime. Khi entity despawn, scheduler chuyển owner sang finalization, thu gọn autosave đang chờ và dùng version của lần ghi trước khi dispatch lần ghi cuối. JOIN fresh nhận `CHARACTER_SAVE_PENDING` và close 1013 trong lúc owner cũ còn giải quyết. [Vòng đời resume](CHARACTER_RESUME.md)

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    participant D as PostgreSQL
    S->>D: CAS cho thế hệ cũ
    C--xS: Socket đóng
    S->>S: Giữ entity và tiếp tục chu kỳ autosave
    Note over S: Retention hết hạn khi write còn chạy
    S->>S: Despawn và giữ finalization entry
    C->>S: AUTH và JOIN lại
    S-->>C: CHARACTER_SAVE_PENDING, close 1013
    D-->>S: Autosave đã giải quyết
    S->>D: Final save nếu X/Y cuối còn dirty và thế hệ đủ điều kiện
    D-->>S: Kết quả ghi hoặc recovery
    S->>S: Giải phóng entry cũ
    C->>S: AUTH và JOIN lại
    S->>D: Khóa hàng và đọc X/Y đã commit
    S-->>C: Player mới và snapshot
```

Shutdown dừng tick, chụp X/Y cuối, drain queue dưới một deadline 10 giây và báo projection còn chưa xác nhận. Nếu crash hoặc không thể lưu trong deadline, điểm nạp lại là X/Y đã commit gần nhất. BR58 còn giới hạn ngoài cửa sổ retention. [Thiết kế Phase 3.5C](CHARACTER_FINALIZATION.md)
