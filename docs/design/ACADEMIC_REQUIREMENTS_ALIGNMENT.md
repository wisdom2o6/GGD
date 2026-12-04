# Đối chiếu thiết kế học thuật WQL cho Phase 3.0

Phase 3 có thể bổ sung xác thực, nhân vật bền vững và quyền điều khiển trên nền Node.js hiện tại. Lát cắt đầu tiên dùng PostgreSQL, với Redis hoãn theo đề xuất cho triển khai một tiến trình authoritative. Chỉ số khởi tạo theo hệ phái, chính sách mất kết nối trong giao tranh và một số quy tắc danh tính cần được duyệt trước khi mở luồng chơi có nhân vật bền vững.

## Nguồn và phạm vi

Đã đọc trực tiếp thân Chương 1 và Chương 2 của [Báo cáo ĐỒ ÁN MMT.docx](<D:/Storage/Đồ án/Đồ án MMT/Báo cáo ĐỒ ÁN MMT.docx>). SHA-256 của bản đối chiếu là `4AD876A8DC22FBAD3FA331639924E415FF64767FA5C118E5198DE529C38C51C0`. Căn cứ gồm đặc tả WQL, hình UML/ERD và bảng cột ở §2.2.7. Mục lục, danh mục hình/bảng và nội dung sót từ mẫu bảng trắng như workspace, room, canvas_shapes và E2EE là lỗi biên tập của báo cáo. Khi hình ERD rút gọn kiểu hoặc bỏ bớt cột, §2.2.7 là nguồn cho tên cột, kiểu và các ràng buộc được ghi rõ.

Danh mục nguồn giữ đủ [79 FR, 60 BR, 55 bảng và 317 cột](ACADEMIC_SOURCE_REFERENCE.md). [Ma trận truy vết](REQUIREMENTS_TRACEABILITY.md) ghi bằng chứng hiện trạng, test cần có và quyết định còn mở. [Lộ trình PostgreSQL](DATABASE_IMPLEMENTATION_ROADMAP.md) ghi schema tối thiểu và các đợt mở rộng.

## Lớp và ranh giới tích hợp

| Thiết kế trong §2.2.3 | Điểm tích hợp hiện tại và đề xuất |
| --- | --- |
| `GameClient`, `InputManager`, `CanvasRenderer`, `NetworkClient` | `src/client/main.ts`, `Input.ts`, `Renderer.ts` và `network/NetworkClient.ts` đảm nhiệm các vai trò tương ứng. Thêm biên HTTP cho vai trò `AuthClient` và `CharacterClient` khi triển khai. |
| `SnapshotBuffer`, `InterpolationSystem`, `ClientWorld`, `PredictionSystem`, `ReconciliationSystem` | `NetworkClient` giữ lịch sử snapshot, nội suy và đọc ack. Prediction/replay và reconciliation theo FR23 là hạng mục mạng riêng sau Phase 3. |
| `GameServer`, `NetworkGateway`, `SessionManager`, `ConnectionMonitor`, `MessageValidator`, `SnapshotBuilder`, `SnapshotBroadcaster` | Tái sử dụng admission, socket map, heartbeat, parser và broadcaster hiện tại. Thêm trạng thái xác thực và binding nhân vật ở biên chờ join. Các tên lớp UML biểu diễn trách nhiệm, việc tách thành lớp riêng cần lý do triển khai. |
| `GameLoop`, `WorldManager`, `GameWorld`, `InputQueue`, `PlayerEntity` và Shared Core | `src/server/GameWorld.ts` và `src/shared` tiếp tục mô phỏng và quyết định kết quả. `Player` runtime nhận dữ liệu khởi tạo từ máy chủ qua điểm spawn đang được rà soát. Không có I/O PostgreSQL/Redis trong tick hoặc đường phát snapshot. |
| `AuthController`, `CharacterController`, `AuthService`, `CharacterService`, `PersistenceService`, các interface repository | Vai trò mới ở lớp ứng dụng/dịch vụ và persistence. Hình server minh họa `PrismaAccountRepository` và `PrismaCharacterRepository`. Lựa chọn driver/ORM thuộc quyết định kỹ thuật sau review. |

## Use case và luồng trong báo cáo

| Use case | Trình tự và nhánh cần bảo toàn | Hình gốc |
| --- | --- | --- |
| UC01 Đăng ký | Nhập username/email/password và xác nhận mật khẩu. Client kiểm sơ bộ, server kiểm lại và kiểm trùng, băm Argon2id, ghi PostgreSQL, trả kết quả và về màn đăng nhập. Lỗi dữ liệu, trùng và lỗi DB có đường riêng. Sequence cho thấy `POST /api/auth/register`, 201 và 409. | [Hoạt động](academic-figures/rId19.png), [tuần tự](academic-figures/rId31.png) |
| UC02 Đăng nhập | `POST /api/auth/login` nhận username hoặc email và password. Kiểm định dạng, rate limit, tra tài khoản, đối chiếu hash, tạo auth session, cấp JWT và vào màn chọn nhân vật. Sequence có 200/401/429. Brief yêu cầu Access Token và Refresh Token, bảng `auth_sessions` lưu refresh hash. | [Hoạt động](academic-figures/rId20.png), [tuần tự](academic-figures/rId32.png) |
| UC04 Quản lý nhân vật | `GET /api/characters` chỉ trả nhân vật thuộc tài khoản. `POST /api/characters` nhận tên và hệ phái, kiểm quota và cấu hình, server khởi tạo chỉ số/vị trí và lưu. Client chọn nhân vật rồi server kiểm ownership lại khi join. | [Hoạt động](academic-figures/rId21.png), [tuần tự](academic-figures/rId33.png) |
| UC05 Vào thế giới | WebSocket handshake → `AUTH(accessToken)` → `AUTH_RESULT` → `JOIN_WORLD(characterId)` → kiểm sở hữu, bộ điều khiển và sức chứa → tải hoặc khôi phục state → bind entity → `WORLD_JOINED` và snapshot đầy đủ → input. Có nhánh hết hạn, sai chủ, trùng controller và khu vực đầy. | [Hoạt động](academic-figures/rId22.png), [tuần tự](academic-figures/rId34.png) |
| UC06 Nối lại | Phát hiện mất kết nối, vô hiệu hóa input/controller cũ, backoff, handshake, `AUTH` lại, `RESUME_SESSION` có kiểm chủ, bind thế hệ socket mới, reset sequence, gửi `SESSION_RESUMED` và full snapshot. Xóa input/snapshot đã cũ. Nếu không resume được thì join lại có xác thực. Nếu server ghi nhận đã chết, client hiển thị trạng thái đó. | [Hoạt động](academic-figures/rId29.png), [tuần tự](academic-figures/rId42.png) |

Biểu đồ cấp cao trong §2.2.1 được giữ nguyên ở [hình 1](academic-figures/rId13.png), [hình 2](academic-figures/rId14.png), [hình 3](academic-figures/rId15.png). Ba lớp gốc ở [tổng quát](academic-figures/rId16.png), [server](academic-figures/rId17.png), [client](academic-figures/rId18.png). Chữ “tài khoản người được mời” trong bước đầu UC02 là phần sót mẫu, luồng Login dùng tài khoản của người đăng nhập.

ERD gốc §2.2.6 gồm [tổng quát](academic-figures/rId44.png), [tài khoản và nhân vật](academic-figures/rId45.png), [thế giới và phần thưởng](academic-figures/rId46.png), [tu luyện và kỹ năng](academic-figures/rId47.png), [vật phẩm và trang bị](academic-figures/rId48.png), [tổ đội và chat](academic-figures/rId49.png), [raid và PvP](academic-figures/rId50.png), [chợ](academic-figures/rId51.png) và [bang hội, công thành](academic-figures/rId52.png).

## Hệ phái và cảnh giới

| Seed danh mục | Nội dung đã ghi trong Chương 1 |
| --- | --- |
| Kiếm Tu, tam giác | Cận chiến, cơ động và không chiến. |
| Pháp Tu, hình tròn | Tầm xa và kiểm soát không gian. |
| Trận Sư, lục giác | Phòng thủ, phản đòn và hỗ trợ đồng đội. |
| Luyện Khí → Trúc Cơ → Kim Đan | 9 tầng mỗi cảnh giới. Thứ tự ghi trong báo cáo dùng làm thứ tự seed. Cấp độ và tầng mặc định 1 trong bảng `characters`. |

Danh mục `character_classes` và `realms` có thể seed theo tên, vai trò và số tầng. Sự hiện diện của một dòng danh mục chưa cấp quyền chơi hệ phái đó. Báo cáo không cung cấp bộ số ban đầu theo hệ phái cho `base_hp`, `base_mp`, `base_attack`, `base_defense`, `move_speed` hay cơ chế chiến đấu riêng. Duyệt những giá trị đó, cách dùng mặc định chí mạng, cảnh giới/bản đồ xuất phát và hệ phái được mở trước khi cho tạo nhân vật thật. HP và sát thương thử nghiệm của arena vẫn là thông số Phase 2.

## Đề xuất kỹ thuật và quyết định chờ duyệt

- PostgreSQL là nguồn bền vững cho account, session và character. Với một tiến trình Node giữ world, giữ bảng quyền điều khiển theo `characterId` trong RAM. Redis có thể phục vụ chia sẻ rate limit, cache phiên hoặc hàng đợi khi mở nhiều tiến trình. Khi đó phải có cơ chế cấp quyền độc quyền và fencing chống owner cũ, với xử lý khi Redis lỗi. Tắt I/O Redis trong simulation/snapshot ở mọi mô hình.
- Lưu hash của refresh token trong `auth_sessions`, dùng access JWT có chữ ký và hạn. Đề xuất kiểm issuer/audience/expiry và trạng thái session tại biên HTTP, AUTH, JOIN/RESUME. Token dài hạn chỉ đi qua luồng HTTP gia hạn. Chốt TTL, vận chuyển và lưu token trên trình duyệt, chính sách rotate/replay, thu hồi và xử lý socket đang mở trước triển khai. Nếu dùng cookie cho refresh, chốt cờ bảo mật và phòng CSRF cùng hợp đồng HTTP.
- Giữ riêng `accountId`, `authSessionId`, `characterId`, socket và ID entity hiện hành. Claim controller theo `characterId` trước khi bind, cấp thế hệ mới mỗi lần bind, và kiểm tra thế hệ khi hoàn tất I/O, release và nhận input. Đề xuất từ chối join mới khi controller còn hoạt động. Resume chỉ được nhận khi có thể xác thực lại và thu hồi controller cũ một cách nguyên tử. Chốt thời gian grace, kết quả damage khi rớt mạng, timeout, restart và tình huống hai tab trước khi đưa vào online. Hoàn tất full snapshot trước khi mở input, bỏ input thuộc kết nối cũ.
- Tương thích legacy/compact liên quan codec snapshot. Khi có luồng online bắt buộc xác thực, cả hai codec phải dùng cùng cổng xác thực, không cho phiên legacy bỏ qua AUTH. Giữ offline độc lập. Chốt phương án version/negotiation trong bước thiết kế hợp đồng, sau đó mới cập nhật giao thức khi wire behavior thay đổi.
- Giữ arena 1280 × 720, combat, respawn, PvE/PvP, 64 slot, 72 transport, simulation 60 Hz, snapshot 20 Hz, early input và interpolation hiện tại. Các sai khác gameplay ghi trong ma trận để duyệt riêng.
