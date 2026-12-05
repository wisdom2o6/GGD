# Phase 3.5C · Final save, shutdown và recovery

## Biên mô phỏng và quyền lưu

Khi retention hết hạn, registry áp dụng deadline hiện hành trước bước mô phỏng tiếp theo. Cleanup xoá binding, thu hồi input, đóng băng X/Y authoritative và despawn entity cùng projectile theo quy tắc hiện có. Shutdown áp dụng cùng biên ngay sau tick cuối đã hoàn tất. Bản ghi finalization giữ projection và quyền ghi trong RAM. Từ thời điểm despawn, DB chậm hoặc retry đều không ảnh hưởng thời gian entity còn nhận sát thương.

Chỉ entity fresh đã nhận ACK hợp lệ được phép lưu, kể cả vị trí fallback. Entity đã ACK giữ quyền lưu trong retention và ở biên finalization sau logout, revoke, deactivation hay hết lease. Quyền lưu thuộc server và bị giới hạn bởi Character ID, account và map đã xác lập. Kết quả DB không cấp lại quyền điều khiển.

Projection chứa Character ID, account ID, map ID, X/Y, expected PostgreSQL version, dirty revision và persistence generation. SQL CAS chỉ cập nhật X/Y, version và timestamp kỹ thuật `updated_at`. Controller generation và UUID runtime có vòng đời riêng. HP/MP hiện tại, cooldown, defeat/respawn, projectile, input và token thuộc runtime. Schema vẫn gồm sáu migration, bảy bảng và 51 cột nguồn.

```mermaid
flowchart TD
  A[Hết retention hoặc shutdown] --> B[Thu hồi controller và khóa rebind]
  B --> C[Chụp X/Y tại tick cuối]
  C --> D[Despawn entity]
  C --> E{Đã ACK và cần lưu?}
  E -->|Có| F[Giữ owner và xử lý final save]
  E -->|Không| G[Bỏ qua ghi]
  F --> H[Kết quả terminal và giải phóng đúng owner]
```

## Hàng đợi và thứ tự ghi

72 transport, 64 admission slot và 64 entity runtime vẫn có giới hạn riêng. Registry lưu có tối đa **64 owner**, tính tổng entity sống, retained, finalization và job đã báo quá hạn còn chờ huỷ. Xóa entity và transport có thể giải phóng slot game trước khi owner được giải phóng. JOIN fresh đã kiểm quyền nhận `CHARACTER_SAVE_PENDING` và close 1013 nếu đầy owner hoặc chính nhân vật đang finalization. Resume trong grace dùng owner hiện tại.

Autosave và final save dùng cùng hàng đợi tối đa 64 mục và hai job nền, tối đa một job cho mỗi nhân vật. Final save và recovery được ưu tiên theo thứ tự chờ. Cả hai phải qua admission nền, nên cấu hình pool 4 vẫn dành hai connection cho công việc foreground khi nền bận. Kỳ autosave 30 giây và lịch rải theo slot được giữ. X/Y khớp checkpoint đã xác nhận có thể bỏ qua UPDATE.

```mermaid
sequenceDiagram
  participant W as GameWorld
  participant S as Scheduler
  participant P as PostgreSQL
  S->>P: Autosave X/Y revision 8 với version 3
  W->>S: Despawn và chụp revision 9
  Note over S: Giữ cùng persistence generation và chặn JOIN mới
  P-->>S: COMMIT được xác nhận, version 4
  S->>P: Final save revision 9 với version 4
  P-->>S: COMMIT được xác nhận, version 5
  S->>S: Giải phóng đúng owner
```

## Lỗi ghi và recovery

Mỗi attempt ghi có tối đa 10 giây. Một chuỗi autosave có tối đa 47 giây từ attempt đầu, gồm bốn attempt và các khoảng đợi 1/2/4 giây. Deadline finalization là **10 giây từ lúc chụp**. Khi shutdown đến trước, lấy deadline sớm hơn. DB_BUSY trước admission, lỗi kết nối, timeout statement và các lỗi transaction an toàn trước COMMIT có thể retry trong ngân sách còn lại. Dirty revision mới không đặt lại bộ đếm. Driver PostgreSQL mặc định có 2 giây acquisition, 5 giây statement, 6 giây chờ phản hồi query và 10 giây idle-in-transaction. Khi huỷ transaction lưu, executor ngừng gửi SQL và loại connection. Attempt đang đợi acquisition bị chặn trước `BEGIN` nếu signal đã huỷ.

Từ 3.5D, nếu finalization dispatch một retry đã đủ hạn nhưng còn đợi queue rồi gặp lại `57P03`, phần chờ đó được trừ khỏi backoff kế tiếp. Khoảng nghỉ sau lỗi vẫn ít nhất một giây. Trần attempt và deadline tuyệt đối giữ nguyên. Các lỗi khác tiếp tục dùng lịch 1/2/4 giây. [Bằng chứng critical path](../benchmarks/PERSISTENCE_ACCEPTANCE.md)

CAS trượt được ghi là xung đột. Khoá theo ID/account/map cũng khiến mất ownership hoặc đổi map không ghi được. Projection sai biên bị từ chối trước SQL. Lỗi ở COMMIT sau khi đã gửi câu lệnh được ghi là `POSITION_COMMIT_UNKNOWN`, kèm mã lỗi gốc nếu có. Thế hệ bị khoá ghi. Sau khi job cũ trả quyền xử lý, finalization có thể dùng một lượt đọc `FOR SHARE` trên đúng ID/account/map. Khóa chờ writer trước nhả hàng. Nếu version quan sát không thấp hơn expected version và X/Y bằng projection cuối, kết quả là **equivalent**. Quan sát đó chứng minh trạng thái cần lưu tồn tại tại thời điểm giữ khóa, còn danh tính giao dịch tạo trạng thái không thể suy ra từ version. X/Y khác, thiếu row, timeout đọc, và hết retry đều cho kết quả thất bại có phân loại. Recovery không gửi UPDATE hay COMMIT lại cho giao dịch cũ.

```mermaid
flowchart LR
  A[Mất xác nhận COMMIT] --> B[Khóa thế hệ ghi]
  B --> C[Giải quyết lượt gọi cũ và loại connection lỗi]
  C --> D[Đọc FOR SHARE trong deadline]
  D -->|Đúng X/Y và version hợp lệ| E[Observed equivalent]
  D -->|Khác hoặc đọc thất bại| F[Báo chưa xác nhận]
  E --> G[Fresh JOIN kiểm quyền và lấy khóa hàng]
  F --> G
```

Khi hết deadline, job còn chạy nhận tín hiệu hủy. Owner của job đó chỉ được giải phóng sau khi promise cũ trả quyền xử lý. Một lượt ghi đã gửi COMMIT vẫn có thể chốt bên PostgreSQL. Mọi fresh load sau khi owner đã giải phóng tiếp tục dùng `FOR SHARE` trước khi nạp dữ liệu và kiểm lại phiên. Nếu DB unavailable hoặc khóa chưa nhả trong thời hạn JOIN, admission bị từ chối tạm thời. Không có replay sau crash. Dữ liệu an toàn để khôi phục là row đã commit; X/Y sau checkpoint có thể mất.

## Shutdown và thoát tiến trình

SIGINT, SIGTERM trên nền tảng có signal và IPC disconnect của parent vào cùng coordinator. Tắt mô phỏng và dừng nhận upgrade, input và HTTP mới trước khi chụp. HTTP đã admission trước biên có thể đang hoàn tất. Shutdown chụp cả entity active lẫn retained, đồng thời yêu cầu đóng WebSocket 1001 và huỷ transport còn kẹt sau tối đa một giây. Drain hai job dùng cùng deadline tuyệt đối 10 giây. Sau drain, pool ngừng nhận công việc và chờ công việc DB đã admission trong phần ngân sách còn lại. Nếu pool vẫn bị giữ khi hết hạn, process báo trạng thái và thoát cưỡng bức với mã 1 sau tối đa 100 ms dành cho báo cáo. Mã 1 cũng dùng khi projection dirty của shutdown còn chưa xác nhận. Gọi shutdown hoặc nhận signal nhiều lần dùng cùng drain.

```mermaid
flowchart TD
  A[Signal hay parent IPC disconnect] --> B[Dừng admission và tick]
  B --> C[Thu hồi input, freeze và despawn]
  C --> D[Đóng transport và drain scheduler]
  D --> E[Đóng pool theo cùng deadline]
  E --> F[Báo confirmed, equivalent, unresolved]
  F --> G[Thoát 0 hoặc 1]
```

`scripts/dev.mjs` chuyển shutdown từ launcher đến server qua IPC và dừng Vite do launcher khởi chạy. Launcher chờ tối đa 11 giây cho backend báo kết quả. Windows console Ctrl+C gửi CTRL_C_EVENT, có thể đến cả parent và child. IPC xử lý cùng vụ shutdown một lần. Gọi `ChildProcess.kill('SIGTERM')` trên Windows có thể kết thúc process trực tiếp. Đường launcher Windows dùng IPC cho shutdown có drain.

Harness 3.5D có thể khởi chạy launcher cùng child IPC và truyền schema test. Khi parent ngắt launcher, nó yêu cầu backend drain theo đường đó. DB reader xác nhận dirty X/Y được ghi qua launcher trước khi mở lại.

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Backend đã restart
  participant P as PostgreSQL
  C->>S: AUTH mới và JOIN
  S->>P: FOR SHARE và kiểm phiên, account, map
  P-->>S: X/Y đã commit và version
  S-->>C: UUID mới, WELCOME fresh và snapshot
  C->>S: ACK
  S->>S: Mở input và autosave
```

## Telemetry và giới hạn

Metrics bounded ghi số yêu cầu, skip, confirmed, equivalent, failure, conflict, unknown COMMIT, lượt đọc recovery, retry exhaustion và JOIN bị chặn. Sample bao gồm thời gian queue/execute, finalization, unsaved age và drain. Báo cáo tiến trình có tổng dirty/confirmed/equivalent/unresolved, tài nguyên cuối và phân loại lỗi không chứa tọa độ, credential hay chuỗi kết nối. Các lỗi terminal trước shutdown được ghi tại biên phát sinh.

BR58 có bằng chứng trong retention. Khi entity despawn hoặc process dừng, fresh JOIN tải tọa độ và tạo lại HP/cooldown/respawn theo runtime. Grace 15 giây, hard cap 30 giây và combat quiet 5 giây tiếp tục là chính sách profile phát triển. [Bằng chứng chạy thử](../benchmarks/CHARACTER_FINALIZATION.md)
