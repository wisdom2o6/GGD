# Vào thế giới Phase 3.6C

## Biên vào thế giới

Nút **Vào thế giới** chỉ bật khi roster hiện tại đã tải chi tiết của UUID thuộc tài khoản. Controller chụp Character ID, tên, ID tài khoản và thế hệ AuthClient. Module gameplay tải động, kiểm lại thế hệ danh tính và kiểm lượt vào còn hiệu lực trước khi đặt selection cho NetworkClient. Nút dành cho lượt vào thủ công. Đăng nhập, khôi phục phiên và chọn nhân vật chỉ thực hiện HTTP.

```mermaid
sequenceDiagram
    participant UI as Sảnh và WorldFlow
    participant L as Runtime tải động
    participant N as NetworkClient
    participant S as Server
    UI->>L: Character ID đã xác minh và thế hệ auth
    L->>N: Tạo một vòng đời transport
    N->>S: Upgrade /play và AUTH
    S-->>N: auth_result
    N->>S: JOIN với Character ID
    S-->>N: WELCOME.admission và full snapshot
    S-->>N: initial_sync với tick và syncId
    N->>S: sync_ack khớp snapshot có Player của phiên
    N-->>UI: ready, fresh hoặc resumed
    L->>L: Mount Canvas, input và vòng lặp
    N->>S: Input sau ACK, có thứ tự trên cùng socket
```

Server xác minh Origin, subprotocol, JWT, phiên, ownership, controller và checkpoint. Client đề nghị snapshot compact và legacy bằng subprotocol hiện hành. Server chỉ nhận input khi ACK hợp lệ đã đổi pha. UI nhận ready sau khi gửi thành công ACK khớp tick và challenge với full snapshot chứa UUID của mình. Wire hiện dùng thứ tự WebSocket cho ACK rồi input. Máy chủ giữ quyền cuối cùng khi có race hết hạn hoặc mất quyền.

| Trạng thái | Dữ liệu và hành động |
| --- | --- |
| Sảnh nhân vật | Selection được xác minh bằng API chi tiết. Roster tải lại khi trở về. |
| `WORLD_LOADING` | Chuẩn bị chunk, tạo socket, AUTH, JOIN, đồng bộ. Hiển thị mốc thật và thời gian retry do NetworkClient đặt nếu có. Hủy và Đăng xuất khả dụng. |
| `IN_WORLD` | Canvas và loop đã mount. Hiển thị tên, kết nối, đồng bộ, admission và HP từ snapshot. Escape mở trình đơn. |
| `RECONNECTING` | Tắt input, hiển thị tình trạng mất kết nối và rủi ro còn nhận sát thương. Thử lại theo NetworkClient. |
| `WORLD_FAILED` | Dừng runtime và timer. Hiển thị phản hồi an toàn và nút về roster. |
| `SESSION_EXPIRED` | Dọn gameplay và dữ liệu bảo vệ. Cho người dùng đăng nhập lại. |

Cancel, logout và lifecycle disposal làm mất hiệu lực lượt vào qua AbortSignal. Promise import muộn, callback từ socket cũ và thách thức ACK đến muộn không có đường nối lại vào lượt đã rời. Host Canvas thuộc runtime và tách khỏi DOM sảnh hoặc trình đơn. Teardown giải phóng socket, reconnect/renewal, RAF, interval gửi input, listener chuột, phím và resize. Bộ đệm snapshot, hành động và hiệu ứng cũ được dọn khi mất kết nối. [Kết nối và vòng đời](CONNECTION_UX.md)

## Ranh giới Phase 3.6D

**LOCALLY ACCEPTED cho Phase 3.6C** trong phạm vi Chrome và WebSocket loopback. Giao diện dùng nền, token, nút và panel đã có. HUD có tình trạng kết nối, nhận diện và sinh lực từ snapshot. Khả năng tiếp cận tổng thể với trình đọc màn hình, kiểm thử đa trình duyệt và rà soát trải nghiệm người chơi thuộc Phase 3.6D. [Hệ thống UI](UI_DESIGN_SYSTEM.md) · [Truy vết FR/BR](REQUIREMENTS_TRACEABILITY.md)

## Tệp triển khai

Thêm `WorldFlow.ts`, `worldScreens.ts`, `connectionEvents.ts` cùng kiểm thử `world-ui.test.ts`, `world-network.test.mjs` và `world-ui-browser.mjs`. Cập nhật Application, entry, roster, CSS, gameplay, Input, Renderer, NetworkClient và fixture Chrome dùng chung. Cập nhật README, kiến trúc, giao thức, quyết định, tiến độ, lộ trình, hệ thống UI, Character UI và truy vết. Phase này dùng backend, migrations, cơ chế lưu và cấu hình combat hiện có.


## Phase 3.6D

Vòng đời admission được xác minh từ tài khoản và nhân vật tạo trong ứng dụng. Dialog và màn hình trạng thái tham chiếu tiêu đề và mô tả trong cây trợ năng. [Bằng chứng Phase 3.6D](../benchmarks/UI_ACCEPTANCE.md)
