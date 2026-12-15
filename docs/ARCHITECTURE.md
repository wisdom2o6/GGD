# Kiến trúc GGD

## Vào thế giới và vòng đời gameplay Phase 3.6C

`Application` chuyển selection đã xác minh cho `WorldFlow`, kèm thế hệ danh tính. Từng lượt có AbortSignal riêng và một runtime tải động. NetworkClient phát mốc kết nối, AUTH, JOIN, đồng bộ và ready sau ACK. Runtime đặt Canvas ở host độc lập. Trình đơn và overlay dùng DOM và giữ nguyên vòng đời socket khi menu mở.

Khi nối lại, NetworkClient dùng chính sách backoff hiện hành. WELCOME phân biệt fresh và resumed. Rời thế giới hoặc logout đóng socket, dọn resource phía trình duyệt và để máy chủ áp dụng retention cùng final save. [Vào thế giới](design/WORLD_ADMISSION_UI.md) · [Kết nối](design/CONNECTION_UX.md)

## Chọn và tạo nhân vật Phase 3.6B

Sau khi xác minh phiên, `Application` mở nhánh `CharacterFlow` gồm tải danh sách, chọn và tạo nhân vật. Nhánh dùng chung AuthClient qua CharacterClient, giữ roster và danh mục theo vòng đời tài khoản, và xếp chi tiết theo ID mới nhất. Giao diện DOM tải động. Chuyển danh tính, hết phiên hoặc logout hủy request và xóa dữ liệu của nhánh.

GET roster cung cấp giới hạn tạo qua header `Character-Quota`. Server giữ transaction kiểm quota khi POST. Kết quả 201 được đối soát bằng roster rồi đọc chi tiết riêng trước khi xác nhận selection. Handoff cho Phase 3.6C gồm account ID và Character ID đã xác minh. [Thiết kế và bằng chứng](design/CHARACTER_UI.md)

## Trang ứng dụng và gameplay Phase 3.6A

`main.ts` chọn tuyến. Trang chính dùng `Application` để quản lý trạng thái, tác vụ auth duy nhất đang chờ và thế hệ màn hình. `screens.ts` mount panel DOM, sở hữu listener và dọn chúng khi đổi màn. `AuthClient` xác thực, khôi phục cookie cùng origin và đọc danh tính bằng API phiên. Form dùng các quy tắc định dạng từ `src/shared/authFields.ts`.

Offline, guest và harness nhân vật nạp động `gameplay.ts`. Module khởi tạo Canvas, Input, Renderer và vòng lặp đúng tuyến. Guest và harness quản lý socket bằng `NetworkClient`. Harness giữ `CharacterClient` và giao thức AUTH → JOIN → snapshot ACK hiện có. Thoát gameplay dọn RAF, timer, listener và socket. Sảnh tài khoản dành biên chọn nhân vật cho Phase 3.6B. [Vòng đời UI và bằng chứng](design/AUTHENTICATION_UI.md)

## Finalization và shutdown Phase 3.5C

Phase 3.5D dùng slot job vừa hoàn tất để tiếp tục dispatch từ cùng hàng đợi khi qua cổng foreground. Việc đưa autosave mới đến hạn vào queue vẫn dùng timer. Finalization credit thời gian retry đã đủ hạn nhưng còn xếp hàng khi gặp lại `57P03`. [Bằng chứng scheduler](benchmarks/PERSISTENCE_ACCEPTANCE.md)

Registry thu hồi controller và chụp X/Y trước despawn. Scheduler dùng cùng hai job và trần 64 owner cho autosave, final save và recovery. PostgreSQL CAS bảo vệ version. COMMIT chưa xác nhận có thể được kiểm bằng đọc khóa hàng. Shutdown đóng admission và mô phỏng trước khi chụp entity active/retained, sau đó drain và đóng pool theo một deadline. [Kiến trúc finalization](design/CHARACTER_FINALIZATION.md)

## Controller và entity Phase 3.5B

Registry xác thực tách controller theo socket khỏi entity theo account, character và UUID runtime. Mất controller làm rỗng intent, còn entity tiếp tục mô phỏng và giữ persistence owner trong grace. JOIN có thể reserve controller mới trên cùng entity sau khi PostgreSQL xác nhận quyền. Slot connection và slot world được đếm độc lập. [Vòng đời và race](design/CHARACTER_RESUME.md)

## Nạp và lưu vị trí Phase 3.5A

`CharacterService` dùng khóa hàng để đợi giao dịch ghi trước, kiểm catalog và trả X/Y đã xác minh cho `GameWorld`. Scheduler persistence quan sát riêng hai tọa độ authoritative sau bước mô phỏng. Timer ngoài simulation gom thay đổi và dùng CAS PostgreSQL trong pool background. Callback chỉ cập nhật thế hệ save đã dispatch. Release despawn Player và giữ chỗ cho tối đa hai write đang hoàn tất. [Thiết kế persistence](design/CHARACTER_PERSISTENCE.md)

## Nhân vật và xác thực WebSocket Phase 3.4

`CharacterService` dùng chung repository và pool PostgreSQL với HTTP auth. API tra theo account đã xác thực. Tạo nhân vật dùng một giao dịch khóa theo account và ghi cả hai bản ghi. Cổng JOIN truy vấn quyền sở hữu và dữ liệu cần thiết trước khi sinh Player. Mỗi controller được lập chỉ mục theo account và nhân vật, gắn với một kết nối và UUID runtime. Input bắt đầu sau ACK snapshot đầu.

AUTH và AUTH_RENEW dùng chung JWT validator. Hạn cục bộ được kiểm ở cổng input, trước tick và lúc fan-out. Batch kiểm phiên chạy ở timer riêng. Logout phát callback sau commit và tước quyền trước HTTP 204. Simulation và fan-out giữ toàn bộ state trong RAM. [Thiết kế và vòng đời](design/CHARACTER_MANAGEMENT.md)

## Biên xác thực HTTP Phase 3.2

Khi bật auth, máy chủ HTTP và WebSocket dùng chung cổng. `src/server/auth` có handler HTTP, guard JWT và PostgreSQL, password service với hàng đợi giới hạn và các dịch vụ phiên. `src/server/db` tập trung repository và transaction. Vite chuyển tiếp `/api/auth` từ origin dev. Máy chủ lắng nghe loopback khi bật auth để có thể đặt sau proxy HTTPS/WSS cùng origin.

Guard cho API dùng account ID và session ID bền vững. Vòng lặp authoritative dùng UUID của Player runtime. HTTP có ngân sách tiếp nhận riêng, ngoài đường xử lý tick, snapshot và WebSocket. [Thiết kế và kiểm thử xác thực](design/AUTHENTICATION_IMPLEMENTATION.md)

## Biên persistence Phase 3.1

`src/server/db` chứa cấu hình, pool PostgreSQL, transaction, migration và repository chạy qua lệnh riêng. Account, auth session và nhân vật bền vững có ID và record riêng với `Player` runtime. Game vẫn khởi động từ `src/server/index.ts` và sử dụng state trong RAM. [Hợp đồng persistence và kiểm thử](design/POSTGRESQL_FOUNDATION.md)

Phase 2.5F kiểm thử biên vòng đời của socket, slot và Player runtime trên cùng cấu hình gameplay. UUID runtime giữ qua respawn và đổi khi reconnect. Các biên danh tính bền vững, nạp nhân vật và phần trạng thái trong RAM được mô tả trong [tài liệu bàn giao Phase 3](PHASE_3_HANDOFF.md).

## Bản gốc

Vòng lặp trong `src/client/offline.ts` dùng `requestAnimationFrame` để gom thời gian, chạy mô phỏng từng bước `1/60` giây rồi vẽ Canvas. Nó lấy kích thước window làm biên đấu trường, cập nhật biên khi resize và dừng mô phỏng ngắn để tạo hit-stop. Mỗi bước cập nhật `Player`, `Dummy` rồi các `Projectile`.

- `Input` dùng sự kiện bàn phím và chuột của DOM để giữ hướng di chuyển, vị trí ngắm và một thao tác đang chờ. `Renderer` dùng Canvas 2D để vẽ lưới, nhân vật, hiệu ứng độ cao và HUD.
- `Player` chuẩn hóa hướng đi, áp dụng gia tốc, quán tính và giới hạn tốc độ, rồi kẹp theo bán kính nhân vật trong đấu trường. Máy trạng thái xử lý nhảy trục Z, combo cận chiến dưới đất và trên không, dash, parry, launcher và hai kỹ năng.
- `Dummy` hướng về người chơi, tự tung đòn theo hồi chiêu và dẫn động theo knockback, hất tung hoặc stagger. `Projectile` đi theo vận tốc đã đặt, hết hạn khi ra biên hoặc hết thời gian sống, và kiểm tra va chạm với dummy theo khoảng cách ngang và chênh lệch Z.
- Các entity, toán và dữ liệu chiến đấu dùng được trong Node.js. Rủi ro khi chuyển đổi là để resize thay đổi thế giới online, thay đổi thứ tự cập nhật chiến đấu, hoặc giữ hai nguồn vị trí online khác nhau.

## Hai chế độ chạy

| Phần | Trách nhiệm |
| --- | --- |
| `src/client/main.ts`, `gameplay.ts`, `Input`, `Renderer` | Chọn tuyến, đọc thao tác, đổi tọa độ chuột giữa viewport và đấu trường, vẽ Canvas |
| `src/client/offline.ts` | Chạy vòng lặp chiến đấu gốc với biên theo viewport |
| `src/client/network/NetworkClient.ts` | Kết nối native WebSocket, gửi input và yêu cầu thao tác, nhận snapshot và phản hồi trúng đòn, báo trạng thái và tự kết nối lại |
| `src/server/GameServer.ts` | Quản lý socket, kiểm tra giao thức, điều phối tick và snapshot, ghi log, đóng kết nối khi dừng |
| `src/server/GameWorld.ts` | Quản lý người chơi, dummy và phi kiếm, giải quyết đòn theo tick, ghi sự kiện và tạo snapshot |
| `src/shared/` | Entity, toán, cấu hình và giao thức JSON |

Online dùng đấu trường 1280 × 720 đơn vị. Client thu phóng theo tỉ lệ và căn giữa đấu trường khi viewport thay đổi. Máy chủ chạy tick cố định 60 Hz và gửi snapshot đầy đủ 20 Hz. Cấu hình mặc định nằm trong `src/shared/config.ts`; `startGameServer` nhận `tickRate` và `snapshotRate` khi cần khởi tạo với tần số khác. Khi event loop trễ, máy chủ bù tối đa năm bước mỗi lần và gửi snapshot mới nhất nếu đến hạn.

## Nhảy và dash online

- Vòng lặp online giảm hồi chiêu và tuổi bộ đệm, cập nhật độ cao, kiểm tra yêu cầu nhảy/dash, cập nhật vận tốc rồi kẹp vị trí vào biên. Offline giữ thứ tự cập nhật chiến đấu và dùng chung các phép tính này. Di chuyển trên mặt đất có tốc độ tối đa 350 đơn vị/s, gia tốc 3.000 đơn vị/s² và ma sát 2.400 đơn vị/s².
- **Nhảy bằng Space.** Bắt đầu khi `z = 0` và trạng thái cho phép thao tác. Độ cao khởi đầu 1, vận tốc bật 540 đơn vị/s và gia tốc rơi `1.350 × 0,95` đơn vị/s² khi di chuyển tự do. Trên không, tốc độ ngang tối đa còn 92%, gia tốc còn 75% và ma sát còn 45%. Nếu đang bấm hướng, cú nhảy giữ cú lấy đà 180 đơn vị/s của bản gốc. Khi tiếp đất, `z` và vận tốc dọc trở về 0. Đòn đánh có thể thay đổi trọng lực trong chế độ offline.
- **Dash bằng Shift.** Bắt đầu từ trạng thái cho phép thao tác khi hồi chiêu đã hết. Hướng dash được khóa theo hướng đi đã chuẩn hóa hoặc hướng nhìn hiện tại nếu đứng yên. Tốc độ là 900 đơn vị/s, thời lượng danh định 0,15 giây và hồi chiêu 0,55 giây tính từ lúc bắt đầu. Khi kết thúc, nhân vật về `IDLE` và vận tốc dash giảm còn 40% trước bước di chuyển tiếp theo. Dash trên không giữ cơ chế đưa vận tốc dọc về 0 trong mỗi tick dash. Cửa sổ đệm thao tác 0,15 giây của nguyên mẫu cho phép thao tác hợp lệ khi nhân vật vừa tiếp đất hoặc vừa hết hồi chiêu.
- Cả hai kỹ năng tuân theo cùng biên thế giới. Client chỉ gửi thao tác. Máy chủ quyết định độ cao, vận tốc, hướng dash và trạng thái kết thúc.

## Hiển thị

Client vẽ nhân vật local từ snapshot mới nhất. Vị trí và góc nhìn của người chơi từ xa được nội suy trên dòng thời gian trễ hai chu kỳ snapshot, khoảng 100 ms mặc định. `dashing` lấy theo mẫu snapshot tại thời điểm hiển thị. Nội suy độ cao bắt đầu từ mẫu đã rời đất và giảm tới 0 ở mẫu tiếp đất. Renderer dùng cùng kiểu bóng, vòng đánh dấu mặt đất và phóng hình theo Z của offline. Vòng sóng và dư ảnh online được dựng từ trạng thái đã nhận. Roster dùng snapshot mới nhất để người chơi vào, rời đấu trường xuất hiện và biến mất kịp thời.

## Mã hóa snapshot online

`GameWorld` tạo một `SnapshotMessage` canonical mỗi lần phát. `GameServer` xác định sự kiện sau tick join và tái sử dụng frame đã stringify trong cùng lần phát khi danh sách sự kiện và định dạng trùng nhau. `src/shared/snapshotCodec.ts` chứa tuple, enum và logic tái dựng compact. Cả hai định dạng dùng chung validator canonical. Trình duyệt đối chiếu mode và tick trước khi đưa snapshot vào bộ đệm tối đa tám mẫu và phát CombatFeedback theo mốc hiển thị.

```mermaid
flowchart LR
    W["GameWorld · SnapshotMessage"] --> F["GameServer · lọc sự kiện theo tick join"]
    F --> L["Legacy JSON v1"]
    F --> C["Codec tuple · s1 JSON v1"]
    L --> B["Kiểm tra byte và gửi WebSocket"]
    C --> B
```

```mermaid
flowchart LR
    WS["Frame từ socket hiện tại"] --> D["Parse theo subprotocol"]
    D --> V["Tái dựng và kiểm tra SnapshotMessage"]
    V --> T["Kiểm tra mode và tick"]
    T --> I["Tối đa tám mẫu nội suy"]
    T --> E["CombatFeedback · lọc ID"]
    I --> R["Renderer Canvas"]
    E --> R
```

[Schema và thương lượng định dạng](NETWORK_PROTOCOL.md#snapshot-compact-phase-25c)

## Từ input đến Canvas

Client tiếp tục đọc hướng và chuột theo nhịp 30 Hz. Một cạnh đổi hướng hoặc thao tác hợp lệ có thể gọi cùng đường gửi sớm, dùng chung hạn 15 lần gửi bổ sung mỗi giây. Gói gửi sớm dùng cùng sequence và hàng đợi action FIFO như gói thường. Khi socket tạm đầy, lần gửi sau tiếp tục xử lý action còn hạn. Máy chủ vẫn lấy hướng mới nhất mỗi tick, chuyển tối đa một action đang chờ vào bộ đệm gameplay và tự xác định tick bắt đầu, kết quả và HP.

```mermaid
flowchart LR
    A["DOM · hướng hoặc action"] --> B["Client · gói định kỳ hoặc gửi sớm"]
    B --> C["WebSocket · seq và action.id"]
    C --> D["Server · validate và hàng đợi"]
    D --> E["Tick 60 Hz · chạy luật gameplay"]
    E --> F["Snapshot hoặc combat event"]
```

```mermaid
flowchart LR
    A["Snapshot · 20 Hz"] --> B["Receive · decode và validate"]
    B --> C["Roster và vị trí local mới nhất"]
    B --> D["Tối đa 8 mẫu · target theo giờ đến"]
    D --> E["Remote, Dummy, phi kiếm, HP và CombatFeedback"]
    C --> F["requestAnimationFrame · Canvas"]
    E --> F
```

`LatencyTrace` là tùy chọn in-process của server. Nó dùng clock đơn điệu riêng và ring hữu hạn. Trang benchmark gắn probe ở rìa DOM, socket và Renderer để đo Canvas bằng clock của trình duyệt. Tick và ID giúp đối chiếu bản ghi giữa hai bên. [Phương pháp và số liệu](benchmarks/LATENCY_RESPONSIVENESS.md)

## Đánh thường và dummy online

Các quy tắc thứ tự và mục tiêu trong những mục về dummy, parry và phi kiếm mô tả PvE. Mục PvP bổ sung quy tắc dành cho giao tranh giữa người chơi.

Offline dùng chuột trái để mở hoặc nối combo. Đòn khóa hướng ngắm khi bắt đầu, giảm vận tốc trong startup, lao nhẹ vào active, rồi giảm vận tốc trong recovery. Dummy có 100 HP, nhận knockback, có thể bị hất lên hoặc stagger khi đáp đất. Offline dummy theo dõi người chơi và tự tung đòn, khôi phục đầy HP ngay khi cạn, và dùng hit-stop khi trúng.

Online và offline dùng chung cả sáu nhịp cận chiến của `Player`. Máy chủ giảm tuổi bộ đệm, cập nhật độ cao và cửa sổ combo, thử thao tác, xử lý đòn hoặc di chuyển, rồi kẹp tọa độ. Đánh thường bắt đầu từ `IDLE` hoặc `MOVE` và chọn bộ đất hoặc không theo Z của tick bắt đầu. Hướng ngắm khóa theo gói chứa yêu cầu. Máy chủ giữ nhịp mô phỏng đều khi trúng đòn.

| Nhịp | Startup / active / recovery (s) | Tầm / góc quạt | Sát thương gốc | Knockback / lao tới (đv/s) | Vận tốc Z lên dummy (đv/s) |
| --- | --- | --- | --- | --- | --- |
| Đất 1 | 0,08 / 0,08 / 0,24 | 95 / 0,65π | 15 | 160 / 220 | — |
| Đất 2 | 0,09 / 0,08 / 0,26 | 105 / 0,80π | 20 | 220 / 260 | — |
| Đất 3 | 0,14 / 0,10 / 0,36 | 130 / 1,15π | 35 | 520 / 360 | — |
| Không 1 | 0,07 / 0,08 / 0,20 | 105 / 0,85π | 18 | 80 / 140 | +180 |
| Không 2 | 0,08 / 0,08 / 0,22 | 115 / 0,95π | 24 | 100 / 160 | +210 |
| Không 3 | 0,12 / 0,10 / 0,34 | 140 / 1,30π | 45 | 260 / 200 | −950 |

- Trong active, `checkArcHit` yêu cầu chênh lệch Z nhỏ hơn 65, khoảng cách tối đa bằng tầm đánh cộng bán kính dummy và hướng nằm trong nửa góc quạt mỗi bên. Khi tâm người chơi nằm trong bán kính mục tiêu, phép thử bỏ qua góc. Mỗi cú chỉ áp dụng sát thương một lần và làm mới cờ trúng khi bắt đầu nhịp tiếp theo. Dummy đang stagger chịu hệ số 1,5, làm tròn theo bản offline. Hai nhịp không đầu hất dummy lên và giữ vận tốc Z của người đánh ít nhất ở 170 đơn vị/s khi trúng trên không. Nhịp cuối đập dummy xuống. Khi dummy chạm sàn với vận tốc dọc dưới −650 đơn vị/s, snapshot có thời gian còn lại của vòng sóng đập đất 0,35 giây. Online dùng cùng hiệu ứng Canvas.
- Hết recovery tự nhiên mới tiến chỉ số, kể cả đòn hụt. Nhịp ba quay vòng về nhịp một. Cửa sổ nối đòn 0,45 giây được đếm khi tự do. Bộ đệm gameplay chỉ chứa một thao tác trong 0,15 giây; thao tác mới thay thế thao tác cũ. Online đo hạn của `ATTACK` từ lúc máy chủ nhận để hàng đợi mạng không kéo dài cửa sổ.
- Di chuyển thường giữ combo. Nhảy hợp lệ, dash hoặc trúng đòn reset chỉ số. Nhảy và dash có thể hủy recovery. Trúng đòn vào `STAGGER`, ngắt pha đánh và khóa đòn mới tới khi hết stagger. ATTACK đã đệm trước khi trúng sẽ hết hạn trong khoảng stagger 0,22 giây. Một yêu cầu mới đủ muộn trong stagger có thể mở nhịp một sau khi hồi phục. Khi gục hoặc rời phiên, trạng thái và bộ đệm bị loại bỏ.
- Tiếp đất reset chỉ số nhưng giữ nguyên dữ liệu cú đang vung, gồm biến thể không chiến và nhịp đã chốt. Nếu cú đó kết thúc recovery sau lúc tiếp đất, quy tắc tăng chỉ số gốc vẫn chạy và cú kế tiếp có thể là nhịp hai trên đất. Không có nhịp nào phụ thuộc projectile.
- Dummy online dùng chung một UUID trong suốt vòng đời máy chủ, bắt đầu tại (832, 360) với 100 HP. Dummy có trọng lực, knockback và stagger khi tiếp đất. Khi HP về 0, dummy đứng yên ở trạng thái `DEFEATED` trong 0,6 giây mô phỏng. Sau đó nó trở về điểm ban đầu, đầy HP và giữ UUID.
- Trong mỗi tick, người chơi cập nhật theo thứ tự vào thế giới. Các cú trúng đọc và cập nhật cùng một HP; vị trí dummy chỉ được cập nhật sau khi xử lý toàn bộ người chơi. Cú kết liễu giới hạn sát thương thực nhận bằng HP còn lại. Người rời phiên trước tick tiếp theo mất cả thao tác đã đệm và cú đang vung. Chỉ dummy là mục tiêu của đánh thường online.
- Client chọn vùng quạt theo bộ đòn, số nhịp và pha rời rạc trong snapshot. Thanh HP, trạng thái dummy và số sát thương dùng cùng mốc snapshot trên dòng thời gian nội suy. Snapshot 20 Hz thể hiện các pha diễn tiến bình thường, nhưng một pha bị hủy giữa hai mẫu hoặc nhiều tick bù có thể bị bỏ qua khi vẽ. Sự kiện hit được đệm tới snapshot kế tiếp.

```mermaid
stateDiagram-v2
    [*] --> TuDo
    TuDo --> Startup: ATTACK còn hạn, chọn nhịp theo Z
    Startup --> Active: Hết startup
    Active --> Recovery: Kết thúc hit window
    Recovery --> TuDo: Tăng nhịp theo modulo 3, mở cửa sổ 0.45 giây
    Startup --> Stagger: Dummy đánh trúng, reset chỉ số
    Active --> Stagger: Dummy đánh trúng, reset chỉ số
    Recovery --> Stagger: Dummy đánh trúng, reset chỉ số
    Stagger --> TuDo: Hết hitstun
    Recovery --> TuDo: Jump hoặc Dash hợp lệ, reset chỉ số
    note right of Recovery
        ATTACK có thể chờ trong bộ đệm 0.15 giây
        và chỉ khởi động khi trở lại tự do.
    end note
```

```mermaid
sequenceDiagram
    participant A as Client A
    participant S as GameServer
    participant W as GameWorld
    participant D as Dummy
    participant B as Client B
    A->>S: input có action ATTACK và aim
    S->>W: Xác thực và đưa yêu cầu vào hàng đợi
    W->>W: Tick xử lý startup, active và recovery
    W->>D: Trong active, áp dụng sát thương nếu hình quạt và Z hợp lệ
    D-->>W: HP mới và sát thương áp dụng
    W-->>S: Snapshot HP và sự kiện MELEE_HIT
    S-->>A: Snapshot và sự kiện của phiên
    S-->>B: Snapshot và sự kiện của phiên
```

## Phản công của dummy online

Offline dummy luôn theo dõi người chơi duy nhất và gọi đòn khi hết hồi chiêu, kể cả khi ở xa. Chỉ pha active xét hình quạt và Z. Dummy theo mục tiêu trong khoảng 60% đầu của startup rồi khóa hướng. Đòn thường trúng trong startup hủy đòn và đặt hồi chiêu 1,2 giây. Đòn hất tung có thể đưa dummy thẳng sang `AIRBORNE`. Người chơi offline lập tức đầy HP khi cạn máu và vẫn nhận stagger của đòn kết liễu.

Online chọn người còn HP gần nhất theo khoảng cách ngang trong tầm 115 cộng bán kính người chơi 22, tức 137 đơn vị. Thứ tự vào trận phá hòa. Hồi chiêu ở `IDLE` giảm khi có mục tiêu hợp lệ. Z, dash và stagger không loại người chơi khỏi bước chọn mục tiêu. Máy chủ khóa ID khi bắt đầu startup, theo đúng người đó trong khoảng 60% đầu rồi khóa góc cho phần còn lại.

| Thông số phản công | Giá trị |
| --- | --- |
| Startup / active / recovery | 0,45 / 0,10 / 0,40 giây |
| Hồi chiêu ban đầu và sau recovery | 2,2 giây |
| Tầm và góc quạt | 115 đơn vị cộng bán kính mục tiêu, góc 0,85π radian |
| Điều kiện độ cao | Chênh lệch Z nhỏ hơn 45 đơn vị |
| Sát thương, lực lao và knockback | 20 HP, 180 và 380 đơn vị/s |
| Hit reaction của người chơi | `STAGGER` 0,22 giây, giảm vận tốc ngang theo hệ số 0,82 mỗi tick |

- Khi active, dummy thử người đã khóa trước, rồi thử những người còn lại theo thứ tự vào trận. Đòn dùng vị trí, Z và hướng thực tế để tìm tối đa một lần tiếp xúc. Người nhảy dưới ngưỡng Z vẫn có thể trúng. Dash có thể đưa người chơi ra khỏi vùng đánh hoặc né theo trạng thái `DASH` sẵn có. Né khi ở trong hình quạt vẫn tiêu thụ lượt tiếp xúc của cú vung.
- Mất kết nối xóa ID đang khóa ngay. Cú vung đã bắt đầu tiếp tục với hướng cuối cùng nếu mục tiêu biến mất. Người khác bước vào hình quạt vẫn có thể trúng. Người đang ở ngoài vùng đánh chỉ bị trúng nếu thực sự lọt vào hình quạt trong pha active.
- Mỗi tick cập nhật người chơi trước rồi mới đến dummy. Vì vậy đòn của người chơi có thể hủy startup, hất tung hoặc kết liễu dummy trước khi dummy gây sát thương trong tick đó. Một đòn trúng từ dummy thay trạng thái người chơi bằng stagger, ngắt đòn đang vung và áp dụng knockback. Máy chủ giữ nhịp mô phỏng đều khi trúng đòn.
- Player gục đứng yên với 0 HP trong 0,6 giây, nằm ngoài tập mục tiêu và bỏ thao tác trong thời gian đó. Sau đó player trở về điểm spawn với đầy HP, giữ ID phiên và yêu cầu input mới. Sát thương kết liễu bị giới hạn bằng HP còn lại. Kết nối lại tạo phiên và ID mới như các phase trước.
- Pha phản công, thanh HP và phản hồi hit cùng theo mốc snapshot trễ khoảng 100 ms. Vị trí local vẫn dùng snapshot mới nhất trong lúc điều khiển. Góc dummy được nội suy khi đứng chờ và được lấy theo mẫu rời rạc trong đòn. Nhân vật đang gục được giữ ở vị trí cuối tới mốc snapshot hồi phục.

```mermaid
sequenceDiagram
    participant A as Client A
    participant W as GameWorld
    participant D as Dummy
    participant S as GameServer
    participant B as Client B
    A->>S: Input di chuyển tới gần dummy
    S->>W: Đưa input đã xác thực vào hàng đợi
    W->>D: Chọn và khóa người còn HP gần nhất
    D->>D: Startup, khóa hướng, active
    D->>W: Kiểm tra hình quạt, độ cao và dash
    W->>W: Cập nhật HP, stagger hoặc gục
    W-->>S: Snapshot và sự kiện MELEE_HIT
    S-->>A: Pha đánh, HP và phản hồi
    S-->>B: Cùng pha đánh, HP và phản hồi
```

## Parry cận chiến online

**E hoặc chuột phải** gửi một yêu cầu `PARRY`. `Player` dùng chung logic online và offline. Parry bắt đầu khi ở mặt đất, hết hồi chiêu và đang `IDLE`, `MOVE` hoặc thu đòn `ATTACK_RECOVERY`. Thao tác không hủy startup, active, dash, stagger hay pha thu parry. Jump, Dash và Attack chờ điều kiện hợp lệ nếu được đệm trong lúc parry. Khi kích hoạt, parry khóa hướng nhìn theo điểm ngắm và reset chỉ số combo.

| Thông số gốc | Giá trị |
| --- | --- |
| Startup và active | Không có pha startup riêng, active 0,18 giây |
| Recovery khi không đỡ được đòn | 0,28 giây |
| Hồi chiêu từ lúc kích hoạt | 0,45 giây, về 0 nếu đỡ thành công |
| Hệ số giảm vận tốc ngang mỗi tick | 0,70 trong active, 0,82 trong recovery |
| Phản ứng khi thành công | Player về `IDLE`, giữ nguyên HP, vận tốc 120 đơn vị/s ngược hướng đòn |
| Phản ứng của dummy trên đất | `STAGGER` 0,85 giây, hồi chiêu kế tiếp 1,5 giây |
| Hit-stop khi parry thành công offline | 0,065 giây |

Thứ tự mô phỏng giữ nguyên. Với từng player theo thứ tự vào trận, máy chủ chuyển thao tác đã xác thực vào bộ đệm, giảm hồi chiêu và tuổi thao tác, cập nhật độ cao và cửa sổ combo, thử kích hoạt, rồi cập nhật pha đánh, phòng thủ và vị trí. Sau khi tất cả player chạy xong, dummy xử lý pha đánh và thử người đã khóa trước, rồi người khác trong hình quạt theo thứ tự vào trận. Chỉ một người nhận tiếp xúc mỗi cú vung.

Dummy chỉ gọi xử lý đòn khi đang active, chưa dùng tiếp xúc, người chơi còn HP, nằm trong hình quạt và chênh lệch Z nhỏ hơn 45. Dash được kiểm tra trước parry trong `receiveMeleeHit`. Hướng nhìn của player dùng để vẽ, không giới hạn hướng parry. Khi player đang `PARRY_ACTIVE`, tiếp xúc tiêu thụ cú vung, không trừ HP, áp dụng hai phản ứng trên và ghi một `PARRY_SUCCESS`. Khi không còn active, đòn hợp lệ trừ tối đa 20 HP, áp dụng knockback 380 và stagger 0,22 giây theo luồng cũ. Đòn hụt không tạo sự kiện. Nhịp mô phỏng online tiếp tục bình thường khi parry.

Kích hoạt và giảm đồng hồ active diễn ra trước bước dummy trong cùng tick. Một yêu cầu hợp lệ có thể đỡ đòn ngay tick kích hoạt. Nếu đồng hồ xuống 0 ở tick có tiếp xúc, player đã vào recovery và chịu sát thương. Sau khi parry hoặc nhận sát thương, các thao tác đang đệm vẫn theo hạn và điều kiện cũ. Khi gục hoặc rời phiên, các thao tác cũ bị xóa. Player hồi sinh và dummy hồi sinh sau 0,6 giây với trạng thái mới; phiên mới không phát lại hiệu ứng.

Client vẽ vòng xanh khi active, vòng đỏ khi thu parry và dòng chữ xác nhận sau sự kiện máy chủ. Player local vẽ pha mới nhất đã nhận. Player từ xa, HP, dummy và xác nhận dùng dòng thời gian nội suy khoảng 100 ms. Với 60 Hz mô phỏng, 30 Hz gửi input và 20 Hz snapshot, thời gian đợi kế tiếp có thể xấp xỉ 17, 33 và 50 ms tương ứng, cộng truyền tải và bộ đệm hiển thị. Dummy có thể đang ở xa hơn trong startup trên máy chủ so với hình đang nhìn thấy. Cửa sổ 0,18 giây được giữ nguyên. Offline không có độ trễ mạng và vẫn có hit-stop. Bản gốc chỉ có projectile từ người chơi đánh dummy. Pha 2.4A giữ mục tiêu này, nên projectile nằm ngoài luồng parry cận chiến.

```mermaid
sequenceDiagram
    participant A as Client A
    participant S as GameServer
    participant W as GameWorld
    participant D as Dummy
    participant B as Client B
    A->>S: Gửi PARRY với seq và action.id
    S->>W: Chuyển yêu cầu đã xác thực
    W->>W: Thử kích hoạt và cập nhật pha phòng thủ
    W->>D: Cập nhật đòn dummy sau player
    D->>W: Kiểm tra tiếp xúc rồi gọi receiveMeleeHit
    alt PARRY_ACTIVE
        W->>W: Giữ HP, hồi cooldown và stagger dummy
        W-->>S: Snapshot cùng PARRY_SUCCESS
    else Tiếp xúc hợp lệ khi không còn active
        W->>W: Trừ HP và áp dụng hit reaction
        W-->>S: Snapshot cùng MELEE_HIT
    end
    S-->>A: Client vẽ kết quả authoritative
    S-->>B: Client vẽ cùng kết quả theo tick
```

## Phi kiếm authoritative

Bản offline có một loại phi kiếm. Player dùng phím **2** để thi triển **Tam Kiếm Trận** (`SKILL_2`). Dummy chỉ đánh cận chiến. Online dùng chung logic cast và kinematics từ `Player` và `Projectile`. Người chơi đủ điều kiện cast khi hết cooldown và đang `IDLE`, `MOVE` hoặc `ATTACK_RECOVERY`. Cast giữ chỉ số combo, khóa hướng theo điểm ngắm của yêu cầu và có thể bắt đầu trên không. Jump, Dash và Parry không hủy trực tiếp pha cast. Dummy đánh trúng trước lúc phóng sẽ ngắt cast. Cast trên không áp dụng hệ số trọng lực 0,22 của bản gốc và phi kiếm giữ Z ở thời điểm xuất phát.

| Thông số | Giá trị gốc |
| --- | --- |
| Số phi kiếm và độ xòe | 3, lệch hướng ngắm −0,22 / 0 / +0,22 radian |
| Startup / recovery / hồi chiêu | 0,09 / 0,18 / 3,2 giây |
| Điểm xuất phát | Bán kính player + 10, tức 32 đơn vị theo hướng từng phi kiếm |
| Tốc độ / bán kính / tuổi thọ | 820 đơn vị/s / 10 đơn vị / 0,85 giây |
| Sát thương và knockback gốc | 14 HP và 90 đơn vị/s |
| Phản ứng khi trúng | Dummy stagger chịu 21 HP. Dummy đã ở trên không nhận vận tốc Z +150 đơn vị/s |
| Tiếp xúc hợp lệ | Tâm phi kiếm cách tâm dummy không quá 34 đơn vị trong XY và chênh lệch Z nhỏ hơn 65 |

- Offline thử vị trí cuối mỗi tick. Ở 60 Hz, phi kiếm tiến khoảng 13,67 đơn vị một tick. Dù bước này nhỏ hơn đường kính va chạm 68, một đường lướt sát mép có thể đi qua một dây cung ngắn với cả hai đầu nằm ngoài. Online thử đoạn di chuyển với hình tròn của dummy tại vị trí sau cập nhật trong tick và lấy điểm vào đầu tiên. Tuổi thọ và biên vẫn được kiểm tra trước va chạm. Offline giữ phép thử tại vị trí cuối và hit-stop 0,025 giây.
- Mỗi phi kiếm có ID số tăng dần và UUID chủ sở hữu. Phi kiếm bay tới khi hết hạn, ra biên hoặc trúng một dummy còn HP. Đòn kết liễu chỉ ghi lượng HP thực tế mất. Phi kiếm có thể bay qua dummy đã gục; dummy hồi sinh ở cuối tick và có thể trúng từ tick tiếp theo.
- Player và đòn cận chiến được cập nhật trước dummy, rồi mới cập nhật phi kiếm theo thứ tự mới nhất trước. Phi kiếm mới có thể bay và trúng ngay tick sinh. Dummy phản công và parry vẫn được xét trong bước dummy. Phi kiếm không xét player, kể cả chủ sở hữu hoặc player đang dash hay parry. Bản gốc không có projectile thù địch hoặc phản xạ.
- Player bị hạ sẽ mất cast chưa hoàn tất, nhưng phi kiếm đã phóng vẫn bay qua lúc hồi sinh nếu còn tuổi thọ. Rời phiên xóa toàn bộ phi kiếm của UUID đó. Kết nối lại tạo UUID mới.
- Giới hạn 384 phi kiếm bằng 64 phiên × hai đợt × ba kiếm. Một phiên chỉ có thể chồng hai đợt khi hồi sinh trước lúc đợt cũ hết hạn, do cooldown bình thường 3,2 giây dài hơn tuổi thọ 0,85 giây. Snapshot chứa ID, owner, vị trí, Z, góc và thời gian còn lại. Client nội suy XY và tuổi thọ theo cùng ID trên dòng thời gian trễ khoảng 100 ms, dựng vệt sáng từ thông số gốc và xóa kiếm tại tick snapshot chứa kết quả. Máy chủ mã hóa payload chung cho các phiên cùng xem được sự kiện.

```mermaid
sequenceDiagram
    participant A as Client A
    participant S as GameServer
    participant W as GameWorld
    participant D as Dummy
    participant B as Client B
    A->>S: SKILL_2, seq, action.id, aim
    S->>W: Chuyển yêu cầu hợp lệ vào hàng đợi
    W->>W: Kiểm tra pha và hồi chiêu, phóng ba phi kiếm
    W->>W: Sau cập nhật Dummy, di chuyển phi kiếm và kiểm tra đoạn va chạm
    W->>D: Trừ HP nếu đòn trúng hợp lệ
    W-->>S: Snapshot và PROJECTILE_HIT
    S-->>A: Vẽ phi kiếm, HP và hiệu ứng
    S-->>B: Vẽ cùng kết quả theo tick
```

```mermaid
stateDiagram-v2
    [*] --> Spawn: Hết startup, gán id và owner
    Spawn --> Active: Bước di chuyển đầu tiên
    Active --> Active: Còn sống, chưa trúng Dummy
    Active --> Hit: Tiếp xúc với Dummy còn HP
    Hit --> Destroyed: Ghi sự kiện đúng một lần
    Active --> Destroyed: Hết tuổi thọ hoặc ra biên
    Active --> Destroyed: Chủ sở hữu rời phiên
    Destroyed --> [*]
```

## PvP authoritative

`GAME_MODE=pvp` bật PvP toàn máy chủ khi khởi động. PvE là mặc định. Máy chủ thông báo chế độ qua WebSocket và client hiển thị trên thanh trạng thái. Cả hai chế độ dùng đấu trường 1280 × 720 và tối đa 64 phiên.

| Nguồn → mục tiêu còn HP | PvE | PvP |
| --- | --- | --- |
| Player cận chiến → Dummy | Có | Có |
| Dummy cận chiến → Player | Có | Có |
| Player cận chiến → Player khác | — | Có |
| Phi kiếm → Dummy | Có | Có |
| Phi kiếm → Player khác owner | — | Có |
| Đòn hoặc phi kiếm → chính người đánh | — | — |

- **Cận chiến.** Mỗi cú vung có tối đa một tiếp xúc với toàn bộ mục tiêu. Máy chủ thử hình quạt gốc, hướng khóa khi bắt đầu, bán kính mục tiêu và chênh lệch Z nhỏ hơn 65. Chọn tâm gần nhất theo XY. Nếu bằng nhau, ưu tiên dummy rồi đến ID player nhỏ hơn theo thứ tự chuỗi. Hụt trong XY hoặc Z giữ lượt tiếp xúc. Dash và parry trong hình quạt dùng hết lượt, kể cả khi có mục tiêu khác trong tầm.
- **Combo và sát thương.** Giữ cả ba nhịp đất và ba nhịp trên không, timing, bộ đệm, lunge và các quy tắc hủy/reset. Player nhận sát thương gốc của nhịp, kẹp theo HP còn lại, knockback ngang theo hướng đòn và stagger 0,22 giây. Hệ số ×1,5 khi stagger, hất tung và đập đất áp dụng cho dummy. Player trúng đòn giữ vận tốc Z hiện tại. Hai nhịp không đầu vẫn nâng vận tốc Z của người đánh lên ít nhất 170 đơn vị/s nếu trúng.
- **Parry.** Giữ active 0,18 giây, recovery 0,28 giây và cooldown 0,45 giây. Đỡ cận chiến hợp lệ từ mọi hướng giữ HP, đưa defender về `IDLE` với cooldown 0 và vận tốc 120 đơn vị/s ngược hướng đòn. Player bị đỡ mất đòn, vận tốc ngang về 0, reset combo, xóa cờ trúng cùng thao tác đang chờ và vào stagger `PVP_PARRY_STAGGER_SECONDS = 0.85`. Các cooldown tiếp tục đếm. Một lần parry chỉ thưởng một lần. Đòn khác cùng tick có thể trúng sau khi defender về `IDLE`.
- **Tam Kiếm Trận.** Giữ thông số, ID, owner và vòng đời ở mục phi kiếm. Mỗi phi kiếm chọn mục tiêu hợp lệ đầu tiên theo điểm vào vòng tròn trên đoạn bay, kể cả khi cả hai đầu đoạn nằm ngoài hình tròn. Phá hòa theo dummy rồi ID player. Player nhận 14 HP sát thương gốc, knockback 90 đơn vị/s và stagger 0,22 giây, giữ vận tốc Z. Ra biên hoặc hết hạn được xét trước va chạm. Phi kiếm dừng tại điểm tiếp xúc và biến mất.
- **Phòng thủ phi kiếm.** Dùng khoảng cách XY và chênh lệch Z nhỏ hơn 65. Phi kiếm đi xuyên người đang dash và có thể chạm người phía sau. Parry không chặn hoặc phản xạ phi kiếm. Trúng phi kiếm trong parry active vẫn gây sát thương và ngắt parry, giữ hồi chiêu còn lại.
- **Gục và hồi sinh.** Máy chủ bỏ người 0 HP khỏi tập mục tiêu, ngừng điều khiển, xóa thao tác cũ và dừng chuyển động. Sau 0,6 giây, người chơi về slot ban đầu với đầy HP, trạng thái mới, cùng ID và các watermark phiên. Trong PvP, hồi sinh diễn ra sau va chạm và có thể trúng từ tick kế tiếp. Slot luôn trong biên. Các nhân vật có thể đứng chồng vì đấu trường dùng di chuyển xuyên qua nhau. Phi kiếm đã phóng vẫn sống đến khi hết điều kiện bay hoặc owner rời phiên.

### Thứ tự một tick PvP

1. Chuyển thao tác hợp lệ vào bộ đệm từng player. Cập nhật timer, độ cao, kích hoạt thao tác, pha phòng thủ, cast và vị trí của toàn bộ player. Cast đủ startup tạo phi kiếm ở bước này. Ghi lại các cú vung đã bước vào xử lý active, gồm tick cuối chuyển sang recovery.
2. Sắp xếp danh sách cú vung theo ID và bắt đầu tại chỉ số `tick % số cú vung`. Xét theo vòng, dùng hình học sau di chuyển của hai phía. Player đánh player và player đánh dummy dùng chung lượt tiếp xúc. Áp dụng sát thương và parry ngay. Đòn trúng hoặc kết liễu hủy cú vung của người bị trúng nếu cú đó còn chờ xử lý. Hai đòn trực tiếp đánh nhau vì thế không đổi sát thương trong cùng tick. Quy tắc xoay tránh đặc quyền theo thứ tự kết nối, nhưng kết quả vẫn phụ thuộc tick và tập người đang vung.
3. Cập nhật dummy và phản công theo quy tắc cũ. Rồi di chuyển phi kiếm mới nhất trước, gồm kiếm vừa phóng. Kiếm đã sinh trong bước 1 vẫn tiếp tục nếu owner gục trong bước 2 hoặc 3.
4. Hồi sinh entity đủ thời gian rồi phát snapshot đầy đủ khi tới kỳ 20 Hz. Giữ sự kiện từ tick tiếp xúc đến kỳ phát theo bộ lọc phiên và giới hạn hàng đợi.

```mermaid
sequenceDiagram
    participant A as Client A
    participant S as GameServer
    participant W as GameWorld
    participant B as Client B
    A->>S: ATTACK với seq, action.id và aim
    S->>W: Xác thực và đưa thao tác vào hàng đợi phiên A
    W->>W: Cập nhật di chuyển, timer và phòng thủ của A và B
    W->>W: Xét hình quạt và độ cao, chọn B, kiểm tra Dash và Parry
    alt B parry hợp lệ
        W->>W: Giữ HP của B, gián đoạn A, ghi PARRY_SUCCESS
    else B nhận đòn
        W->>W: Cập nhật HP, knockback và trạng thái gục, ghi MELEE_HIT
    end
    W-->>S: Snapshot và sự kiện từ mô phỏng
    S-->>A: Phát kết quả theo phiên để A vẽ
    S-->>B: Phát cùng trạng thái theo tick để B vẽ
```

Chi phí kiểm tra PvP tăng theo bình phương số player cho melee và theo tích số phi kiếm với số player cho đạn. 64 player và 384 phi kiếm cho tối đa 24.576 cặp phi kiếm–mục tiêu, gồm dummy và bỏ owner, trước khi lọc theo trạng thái. Máy chủ giữ 60 Hz mô phỏng, 20 Hz snapshot, 384 phi kiếm và ngắt socket khi hàng chờ gửi vượt 64 KiB ở lần gửi tiếp theo. Client giữ nội suy khoảng 100 ms, đồng bộ HP và phản hồi xác nhận theo snapshot.

## Quan sát hiệu năng

Bộ đo Phase 2.5E giữ các fixture ngoài runtime. `balance.mjs` chạy GameWorld với tick điều khiển được, `duel-network.mjs` đặt fixture có client WebSocket thật, còn probe Chrome so mốc receipt, Canvas và contact server. Cấu hình thử xoay theo lượt gặp chỉ sống trong một fixture hai người. [Phương pháp và kết quả fairness](benchmarks/PVP_FAIRNESS_BALANCE.md)

`ServerMetrics` là tham số tùy chọn của `startGameServer`. Nó đo mô phỏng và bước projectile, scheduler, tạo snapshot, JSON serialization, vòng gửi và các bộ đếm socket/gameplay. Mẫu chi tiết có trần, CPU/heap lấy từ tiến trình server, và việc ghi kết quả diễn ra ngoài vòng tick. Server thường chạy không bật hook đo. Benchmark dùng tiến trình server riêng, load client WebSocket và IPC lấy số liệu tổng hợp. Các phép đo không thêm route hoặc message gameplay. [Phương pháp benchmark](BENCHMARK_METHODOLOGY.md)

## Vòng đời kết nối và hàng đợi gửi

Socket qua upgrade giữ một slot khi chờ `join`. Chỉ socket đã join mới có UUID, đọc snapshot và sở hữu player. Máy chủ giải phóng slot, timer join, player, input chờ và phi kiếm của owner bằng cùng một đường cleanup. Close do server khởi tạo thu hồi quyền ngay. Nếu server đã quan sát socket chuyển khỏi `OPEN`, bước mô phỏng hoặc bước xét capacity thu hồi slot trước khi chờ callback close. Callback còn lại kiểm tra theo đối tượng socket; việc xử lý lặp không đụng đến phiên mới. Server chứa tối đa 64 slot và tối đa 72 transport WebSocket để giữ chỗ hữu hạn cho close đang hoàn tất.

```mermaid
stateDiagram-v2
    [*] --> AwaitingJoin: Upgrade và giữ slot
    AwaitingJoin --> Active: Join hợp lệ, tạo UUID
    AwaitingJoin --> Closing: Hết hạn hoặc đóng
    Active --> Closing: Close, lỗi, heartbeat hoặc backlog
    Closing --> Closed: Transport close
    note right of Closing
      Bỏ slot và entity khi server quan sát close
      Nếu transport close đến trước, cleanup thực hiện tại callback đó
    end note
```

Server áp dụng ngân sách 64 KiB trên phần đệm `ws.bufferedAmount` của từng socket đang có dữ liệu chờ. Đo kích thước UTF-8 và cộng tối đa 10 byte header của frame tiếp theo. Socket queue rỗng có thể nhận một snapshot đầy đủ lớn hơn ngưỡng. Khi frame tiếp theo sẽ vượt ngân sách trên queue đang có dữ liệu, kết thúc socket và tiếp tục gửi cho các phiên còn lại. Không có hàng đợi snapshot dự phòng trong game server. Phản hồi control JSON dùng cùng biên bộ nhớ, còn ping/pong WebSocket phục vụ liveness. [Quy tắc giao thức](NETWORK_PROTOCOL.md)

```mermaid
flowchart TD
    A[Frame sắp gửi] --> B{Socket OPEN?}
    B -- Không --> C[Bỏ lần gửi]
    B -- Có --> D{Queue đang có dữ liệu và dự kiến vượt 64 KiB?}
    D -- Không --> E[Giao frame đầy đủ cho ws]
    D -- Có --> F[Thu hồi slot và terminate]
    E --> G[Tiếp tục tới socket kế tiếp]
    F --> G
```


## Phase 3.6D

Runtime gameplay xác thực nằm trước lớp UI trong DOM để nối thứ tự focus Canvas → HUD. Vòng đời input theo AbortSignal. Blur, tab ẩn và focus sang điều khiển DOM dùng cùng đường neutralize của client. [Khả năng tiếp cận](design/UI_ACCESSIBILITY.md)


## Phase 3.7A

Bổ sung sơ đồ B1–B5 qua trình duyệt/proxy, API và WebSocket, controller, scheduler, DB và cấu hình vận hành. Phạm vi một tiến trình giữ SQL theo ownership, lease, ACK và CAS. Quyền runtime DB và biên triển khai HTTPS/WSS cần chốt trước khi mở môi trường chia sẻ. [Mô hình đe dọa](security/THREAT_MODEL.md)


## Phase 3.7B

Server đọc ledger migration theo runtime role khi bật auth. CLI migrate dùng credential riêng. Khi cấu hình proxy, cả HTTP và upgrade WS xác minh hop trước công việc xác thực. Refresh khóa quota theo session trong transaction sau khi xác minh cookie. [Hardening](security/SECURITY_HARDENING.md)

## Sự kiện bảo mật

Backend gửi JSON Lines qua một worker stderr. HTTP gắn request ID, WebSocket gắn ID transport riêng khi có lỗi, còn persistence báo CAS/COMMIT/finalization theo mã nội bộ. Giới hạn batch và cơ chế bỏ bản ghi giúp tick tiếp tục khi sink chậm. [Schema và ranh giới](security/SECURITY_OBSERVABILITY.md)


## Phase 4.1 + Phase 5.1A

Đấu trường và Bích Lâm chạy trên hai GameWorld trong cùng một scheduler 60 Hz. Controller xác thực được gắn vào đúng thực thể và bản đồ xuyên suốt ACK và resume. Snapshot 20 Hz được mã hóa theo bản đồ, codec và phần sự kiện kể từ lần JOIN. Dữ liệu cảnh giới, ngưỡng EXP và chỉ số chi tiết gửi qua control frame sau ACK hoặc khi ghi EXP thành công.

Bản đồ dùng chung hình học từ `src/shared/worldMap.ts`. Player và quái dùng quét theo từng trục, còn vật cản che melee, tầm nhìn và đường bay. Renderer cắt vùng nhìn, kẹp camera vào biên và đổi hệ tọa độ con trỏ trước khi chuẩn hóa aim.

Hàng đợi EXP chạy ngoài tick. PostgreSQL khóa bản ghi nhân vật theo phạm vi chủ và bản đồ, so sánh projection level/EXP trong giao dịch cấp thưởng. Autosave vẫn dùng version CAS riêng cho vị trí. Bản đồ lưu của khách tham quan vẫn là Đấu trường. [Công thức, giao dịch và kiểm thử](design/RPG_WORLD_FOUNDATION.md)

## Package 06 · Nhiều vùng trong cùng tiến trình

Tick cố định step Đấu trường, Bích Lâm, Thiên Cơ Thành và Huyền Cơ Di Tích trên cùng đồng hồ. Fanout chỉ gửi snapshot của `session.world`. Map điều khiển va chạm, NPC, cổng, spawn quái và luật chiến đấu. Server chuyển cùng player entry trong một lượt đồng bộ, dùng cổng ACK hiện hành với lệnh mang thế hệ map. Mọi vùng dùng chung admission, lease, lưu vị trí, hàng đợi reward và giới hạn đạn. Định danh map lưu trong scope PostgreSQL vẫn thuộc checkpoint nhân vật. Map chiến lợi phẩm được ghi riêng trên chính dòng drop.

[Chi tiết triển khai](design/WORLD_EXPANSION_BOSS_SYSTEM.md)
