# Kiến trúc GGD

## Bản gốc

Entry point `src/client/main.ts` dùng `requestAnimationFrame` để gom thời gian, chạy mô phỏng từng bước `1/60` giây rồi vẽ Canvas. Nó lấy kích thước window làm biên đấu trường, cập nhật biên khi resize và dừng mô phỏng ngắn để tạo hit-stop. Mỗi bước cập nhật `Player`, `Dummy` rồi các `Projectile`.

- `Input` dùng sự kiện bàn phím và chuột của DOM để giữ hướng di chuyển, vị trí ngắm và một thao tác đang chờ. `Renderer` dùng Canvas 2D để vẽ lưới, nhân vật, hiệu ứng độ cao và HUD.
- `Player` chuẩn hóa hướng đi, áp dụng gia tốc, quán tính và giới hạn tốc độ, rồi kẹp theo bán kính nhân vật trong đấu trường. Máy trạng thái xử lý nhảy trục Z, combo cận chiến dưới đất và trên không, dash, parry, launcher và hai kỹ năng.
- `Dummy` hướng về người chơi, tự tung đòn theo hồi chiêu và dẫn động theo knockback, hất tung hoặc stagger. `Projectile` đi theo vận tốc đã đặt, hết hạn khi ra biên hoặc hết thời gian sống, và kiểm tra va chạm với dummy theo khoảng cách ngang và chênh lệch Z.
- Các entity, toán và dữ liệu chiến đấu dùng được trong Node.js. Rủi ro khi chuyển đổi là để resize thay đổi thế giới online, thay đổi thứ tự cập nhật chiến đấu, hoặc giữ hai nguồn vị trí online khác nhau.

## Hai chế độ chạy

| Phần | Trách nhiệm |
| --- | --- |
| `src/client/main.ts`, `Input`, `Renderer` | Chọn chế độ, đọc thao tác, đổi tọa độ chuột giữa viewport và đấu trường, vẽ Canvas |
| `src/client/offline.ts` | Chạy vòng lặp chiến đấu gốc với biên theo viewport |
| `src/client/network/NetworkClient.ts` | Kết nối native WebSocket, gửi input và yêu cầu thao tác, nhận snapshot và phản hồi trúng đòn, báo trạng thái và tự kết nối lại |
| `src/server/GameServer.ts` | Quản lý socket, kiểm tra giao thức, điều phối tick và snapshot, ghi log, đóng kết nối khi dừng |
| `src/server/GameWorld.ts` | Quản lý người chơi và dummy, giải quyết đòn theo tick, ghi sự kiện và tạo snapshot |
| `src/shared/` | Entity, toán, cấu hình và giao thức JSON |

Online dùng đấu trường 1280 × 720 đơn vị. Client thu phóng theo tỉ lệ và căn giữa đấu trường khi viewport thay đổi. Máy chủ chạy tick cố định 60 Hz và gửi snapshot đầy đủ 20 Hz. Cấu hình mặc định nằm trong `src/shared/config.ts`; `startGameServer` nhận `tickRate` và `snapshotRate` khi cần khởi tạo với tần số khác. Khi event loop trễ, máy chủ bù tối đa năm bước mỗi lần và gửi snapshot mới nhất nếu đến hạn.

## Nhảy và dash online

- Vòng lặp online giảm hồi chiêu và tuổi bộ đệm, cập nhật độ cao, kiểm tra yêu cầu nhảy/dash, cập nhật vận tốc rồi kẹp vị trí vào biên. Offline giữ thứ tự cập nhật chiến đấu và dùng chung các phép tính này. Di chuyển trên mặt đất có tốc độ tối đa 350 đơn vị/s, gia tốc 3.000 đơn vị/s² và ma sát 2.400 đơn vị/s².
- **Nhảy bằng Space.** Bắt đầu khi `z = 0` và trạng thái cho phép thao tác. Độ cao khởi đầu 1, vận tốc bật 540 đơn vị/s và gia tốc rơi `1.350 × 0,95` đơn vị/s² khi di chuyển tự do. Trên không, tốc độ ngang tối đa còn 92%, gia tốc còn 75% và ma sát còn 45%. Nếu đang bấm hướng, cú nhảy giữ cú lấy đà 180 đơn vị/s của bản gốc. Khi tiếp đất, `z` và vận tốc dọc trở về 0. Đòn đánh có thể thay đổi trọng lực trong chế độ offline.
- **Dash bằng Shift.** Bắt đầu từ trạng thái cho phép thao tác khi hồi chiêu đã hết. Hướng dash được khóa theo hướng đi đã chuẩn hóa hoặc hướng nhìn hiện tại nếu đứng yên. Tốc độ là 900 đơn vị/s, thời lượng danh định 0,15 giây và hồi chiêu 0,55 giây tính từ lúc bắt đầu. Khi kết thúc, nhân vật về `IDLE` và vận tốc dash giảm còn 40% trước bước di chuyển tiếp theo. Dash trên không giữ cơ chế đưa vận tốc dọc về 0 trong mỗi tick dash. Cửa sổ đệm thao tác 0,15 giây của nguyên mẫu cho phép thao tác hợp lệ khi nhân vật vừa tiếp đất hoặc vừa hết hồi chiêu.
- Cả hai kỹ năng tuân theo cùng biên thế giới. Client chỉ gửi thao tác. Máy chủ quyết định độ cao, vận tốc, hướng dash và trạng thái kết thúc.

## Hiển thị

Client vẽ nhân vật local từ snapshot mới nhất. Vị trí và góc nhìn của người chơi từ xa được nội suy trên dòng thời gian trễ hai chu kỳ snapshot, khoảng 100 ms mặc định. `dashing` lấy theo mẫu snapshot tại thời điểm hiển thị. Nội suy độ cao bắt đầu từ mẫu đã rời đất và giảm tới 0 ở mẫu tiếp đất. Renderer dùng cùng kiểu bóng, vòng đánh dấu mặt đất và phóng hình theo Z của offline. Vòng sóng và dư ảnh online được dựng từ trạng thái đã nhận. Roster dùng snapshot mới nhất để người chơi vào, rời đấu trường xuất hiện và biến mất kịp thời.

## Đánh thường và dummy online

Offline dùng chuột trái để mở hoặc nối combo. Đòn khóa hướng ngắm khi bắt đầu, giảm vận tốc trong startup, lao nhẹ vào active, rồi giảm vận tốc trong recovery. Dummy có 100 HP, nhận knockback, có thể bị hất lên hoặc stagger khi đáp đất. Offline dummy theo dõi người chơi và tự tung đòn, khôi phục đầy HP ngay khi cạn, và dùng hit-stop khi trúng.

Online dùng chung máy trạng thái và cấu hình nhịp đầu trên đất hoặc trên không của `Player`. Thứ tự xử lý trong tick gồm trọng lực, kiểm tra thao tác đang đệm, xử lý đòn hoặc di chuyển, rồi kẹp tọa độ. Đánh thường bắt đầu từ `IDLE` hoặc `MOVE`. Nhảy hợp lệ hoặc dash có thể hủy recovery theo quy tắc của bản offline. Online giữ nhịp đầu cho từng cú đánh. Máy chủ khóa hướng theo điểm ngắm của gói chứa yêu cầu và mô phỏng ở tốc độ cố định trong cả lúc trúng đòn.

| Nhịp đầu | Startup / active / recovery | Tầm / góc quạt | Sát thương | Knockback / lao tới |
| --- | --- | --- | --- | --- |
| Mặt đất | 0,08 / 0,08 / 0,24 s | 95 đơn vị / 0,65π rad | 15 | 160 / 220 đơn vị/s |
| Trên không | 0,07 / 0,08 / 0,20 s | 105 đơn vị / 0,85π rad | 18 | 80 / 140 đơn vị/s |

- Trong active, `checkArcHit` yêu cầu chênh lệch Z nhỏ hơn 65, khoảng cách tối đa bằng tầm đánh cộng bán kính dummy và hướng nằm trong nửa góc quạt mỗi bên. Khi tâm người chơi nằm trong bán kính mục tiêu, phép thử bỏ qua góc. Mỗi cú chỉ áp dụng một lần. Đòn trên không đầu tiên giữ lực hất 180 đơn vị/s. Dummy đang stagger chịu hệ số 1,5, làm tròn theo bản offline.
- Dummy online dùng chung một UUID trong suốt vòng đời máy chủ, bắt đầu tại (832, 360) với 100 HP. Dummy có trọng lực, knockback và stagger khi tiếp đất. Khi HP về 0, dummy đứng yên ở trạng thái `DEFEATED` trong 0,6 giây mô phỏng. Sau đó nó trở về điểm ban đầu, đầy HP và giữ UUID.
- Trong mỗi tick, người chơi cập nhật theo thứ tự vào thế giới. Các cú trúng đọc và cập nhật cùng một HP; vị trí dummy chỉ được cập nhật sau khi xử lý toàn bộ người chơi. Cú kết liễu giới hạn sát thương thực nhận bằng HP còn lại. Người rời phiên trước tick tiếp theo mất cả thao tác đã đệm và cú đang vung. Chỉ dummy là mục tiêu của đánh thường online.
- Client vẽ vùng quạt của đòn bằng pha rời rạc từ snapshot. Thanh HP, trạng thái dummy và số sát thương dùng cùng mốc snapshot trên dòng thời gian nội suy. Client giữ tỷ lệ và màu của vùng chém, bóng, dummy và thanh máu từ Canvas hiện có.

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
