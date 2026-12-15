# Giao thức WebSocket v1

Khi bật trusted proxy, upgrade xác thực cần đi qua peer loopback đã cấu hình, có proof hợp lệ cùng forwarded-for đơn và scheme đúng. Các cổng Origin, path, subprotocol, AUTH, JOIN và ACK tiếp tục áp dụng. [Profile proxy](security/DEPLOYMENT_SECURITY_PROFILE.md)

Phase 3.5B dùng cùng `join { characterId }` sau AUTH. `welcome.admission` là `resumed` với cùng Runtime Player UUID hoặc `fresh` với UUID mới. Sau cả hai nhánh, server gửi snapshot đầy đủ và `initial_sync`, rồi mới mở input khi ACK khớp. `CONTROLLER_EXISTS` chặn reserve trùng. `CHARACTER_RETENTION_EXPIRED` và `CHARACTER_SAVE_PENDING` đóng 1013 để client dùng backoff. Khi fresh load đủ quyền sau expiry, server trả X/Y đã commit và UUID mới. Hai layout snapshot giữ nguyên. [Chính sách deadline](design/CHARACTER_RESUME.md)

Phase 3.5C dùng `CHARACTER_SAVE_PENDING` cho JOIN khi owner cũ đang finalization hoặc khi hết sức chứa owner lưu. Fresh JOIN thử lại theo backoff, đọc row dưới khóa và đồng bộ theo ACK hiện có. Shutdown đóng socket bằng mã 1001, dừng HTTP mới và từ chối upgrade mới trong khi listener còn nhận request. Sau restart, client thực hiện AUTH/JOIN và ACK với UUID mới. [Finalization và recovery](design/CHARACTER_FINALIZATION.md)

Phase 3.5D kiểm lại barrier với 64 owner finalizing sau despawn, khi slot runtime và socket đã trống. Trong khoảng này JOIN cùng character và JOIN character khác đều có thể nhận `CHARACTER_SAVE_PENDING` cho tới khi scheduler giải phóng quyền ghi hoặc còn sức chứa. [Kiểm thử sức chứa](benchmarks/PERSISTENCE_ACCEPTANCE.md)

Phase 3.5A giữ các subprotocol và frame Phase 3.4. Nhân vật xác thực nạp X/Y đã lưu cho Player mới trước WELCOME và snapshot đầu. JOIN lại có thể nhận `CHARACTER_SAVE_PENDING` với close 1013 khi lượt ghi cũ còn giải quyết. Client thử lại theo backoff hiện có. Sau khi JOIN thành công, UUID runtime và sequence bắt đầu mới, còn tọa độ lấy từ PostgreSQL nếu hợp lệ. [Nạp và lưu vị trí](design/CHARACTER_PERSISTENCE.md)

Khi `AUTH_ENABLED=true`, Phase 3.4 xác thực tại `/play`. Upgrade yêu cầu Origin khớp và `ggd-auth-character-v1-legacy` hoặc `ggd-auth-character-v1-compact-1`. Mã Phase 3.3 `ggd-auth-v1-legacy` và `ggd-auth-v1-compact-1` nhận HTTP 426 nếu client chỉ đề nghị phiên bản cũ. Server ưu tiên compact. Hai định dạng snapshot giữ nguyên layout. Listener Node giữ giới hạn tổng HTTP header 8 KiB và deadline đọc header/request 10 giây cho cổng dùng chung. Khi auth tắt, guest dùng đường admission Phase 2.

Welcome, form và roster chỉ dùng HTTP. Từ Phase 3.6C, nút **Vào thế giới** ở roster mở socket xác thực với Character ID đã xác minh. Các mốc UI theo sự kiện transport, AUTH, JOIN và snapshot. Client chỉ mount input gameplay sau khi gửi ACK khớp full snapshot chứa Player hiện tại. Server tiếp tục quyết định quyền sau khi nhận ACK. `AUTH_TIMEOUT` kết thúc lượt vào và giữ phiên HTTP, còn lỗi xác thực terminal yêu cầu đăng nhập lại. Client guest dùng `/?mode=guest` khi auth tắt. Tuyến kiểm thử ở Vite dev là `/?characterDev=1`. `/?mode=offline` dùng mô phỏng cục bộ. [Vòng đời UI](design/WORLD_ADMISSION_UI.md)

Sau `auth_result`, gửi đúng ba trường `{"version":1,"type":"join","characterId":"123e4567-e89b-42d3-a456-426614174000"}`. Server kiểm owner, session, hệ phái, cảnh giới, stats và arena. Sau khi claim controller, server gửi `welcome`, full snapshot và `initial_sync`. Input chỉ được nhận sau `sync_ack` khớp tick và challenge. JOIN thiếu ID bị từ chối bằng `CHARACTER_REQUIRED`, sai schema bằng `INVALID_CHARACTER_JOIN`, đang tra cứu bằng `JOIN_PENDING`, và trùng controller bằng `CONTROLLER_EXISTS`. Nhân vật thiếu hoặc khác chủ trả `CHARACTER_NOT_FOUND`. Nhân vật không đủ điều kiện trả `CHARACTER_UNAVAILABLE`. Pool quá tải hoặc lỗi DB trả `DB_BUSY` hoặc `CHARACTER_DB_UNAVAILABLE` và đóng bằng 1013.

`playerId` trong WELCOME, snapshots và sự kiện tiếp tục là UUID runtime. Renewal trên cùng account/session giữ binding và runtime UUID. Reconnect bắt đầu AUTH và JOIN lại với Character ID, rồi lấy UUID runtime mới. [Schema control frame Phase 3.3](design/AUTHENTICATED_WEBSOCKET.md) · [Lifecycle Phase 3.4](design/CHARACTER_MANAGEMENT.md)

Phase 2.5F dùng giao thức v1 hiện hành. Browser đề nghị compact và legacy, server chọn compact khi được đề nghị, còn server Phase 2.5B chọn legacy. Các phép thử tương thích, admission, validation và replay theo socket có liên kết trong [báo cáo nghiệm thu](PHASE_2_ACCEPTANCE.md).

PvP yêu cầu một trong hai WebSocket subprotocol hỗ trợ PvP. PvE có thể dùng snapshot legacy với đề nghị khả năng mở rộng mà server chưa hiểu. Kiểm tra phiên bản và schema của tin JSON v1 vẫn áp dụng trên mỗi socket.

Mỗi WebSocket text message chứa một JSON object. Tin điều khiển và snapshot legacy dùng `version: 1` và `type`. Snapshot compact dùng envelope riêng sau khi thương lượng WebSocket subprotocol. Kết nối mới gửi `join` trong 5 giây. Mỗi phiên đã join có một UUID do máy chủ cấp. Thời gian `serverTime` tính bằng mili giây Unix và `tick` đếm bước mô phỏng từ khi máy chủ bắt đầu chạy.

## Client → máy chủ

| Type | Ví dụ | Hành vi |
| --- | --- | --- |
| `join` | `{"version":1,"type":"join"}` | Vào đấu trường guest khi auth tắt |
| `join` xác thực | `{"version":1,"type":"join","characterId":"123e4567-e89b-42d3-a456-426614174000"}` | Vào đấu trường bằng nhân vật thuộc tài khoản |
| `input` | `{"version":1,"type":"input","seq":0,"move":{"x":1,"y":0},"aim":{"x":0.5,"y":0.5}}` | Gửi hướng di chuyển và điểm chuột đã chuẩn hóa theo đấu trường |
| `ping` | `{"version":1,"type":"ping","nonce":23}` | Yêu cầu phản hồi `pong` để đối chiếu theo nonce |

`seq` và `nonce` là số nguyên an toàn không âm. `move.x` và `move.y` là số hữu hạn trong khoảng `[-1, 1]`. Máy chủ chuẩn hóa độ dài hướng đi. Hai thành phần `aim` là số hữu hạn trong khoảng `[0, 1]`. Cả hai vector chỉ có hai trường `x` và `y`.

`input` có thể kèm một yêu cầu nhảy, dash, đánh thường, parry hoặc Tam Kiếm Trận.

```json
{"version":1,"type":"input","seq":1,"move":{"x":0,"y":0},"aim":{"x":0.65,"y":0.5},"action":{"id":0,"type":"ATTACK"}}
```

`action` có đúng hai trường. `id` là số nguyên an toàn không âm, tăng dần trong phiên và dùng chung cho `JUMP`, `DASH`, `ATTACK`, `PARRY` và `SKILL_2`. E và chuột phải tạo lệnh `{"id":2,"type":"PARRY"}` một lần mỗi lần nhấn. Phím 2 tạo lệnh `{"id":3,"type":"SKILL_2"}`. Hướng ngắm lấy từ gói chứa action. Máy chủ từ chối trường do client gửi như vị trí phóng, ID phi kiếm, owner, tốc độ, sát thương, hồi chiêu hoặc xác nhận hit.

Máy chủ bỏ gói có `seq` trùng hoặc cũ. Gói hợp lệ vẫn cập nhật hướng đi/ngắm nếu `action.id` đã dùng hoặc cũ hơn. Hàng đợi mạng ở hai đầu giữ tối đa 120 yêu cầu và loại mục cũ nhất nếu đầy. Máy chủ chuyển tối đa một yêu cầu còn hạn mỗi tick vào bộ đệm gameplay 0,15 giây theo thứ tự nhận. Gói chỉ có di chuyển giữ thao tác đang chờ. Nếu một thao tác chưa thể chạy, thao tác mới khi vào bộ đệm sẽ thay thế thao tác đó theo quy tắc của nguyên mẫu. `ATTACK`, `PARRY` và `SKILL_2` hết hạn sau 150 ms tính từ lúc máy chủ nhận. Jump/dash giữ hạn chờ 500 ms của tầng mạng. Trình duyệt loại yêu cầu chưa gửi quá hạn và xóa hàng đợi khi ngắt kết nối. Sau 500 ms thiếu input mới, hướng đi về 0 và vận tốc tự do giảm theo ma sát.

Browser gửi theo nhịp 30 Hz và có hạn chung 15 lần gửi sớm mỗi giây cho cạnh đổi hướng hoặc thao tác mới. Cả hai đường dùng cùng gói `input`, sequence, queue FIFO và kiểm tra `bufferedAmount`. `lastProcessedSeq` xác nhận mẫu hướng/ngắm hợp lệ gần nhất đã đưa vào tick và có thể nhảy qua các gói bị mẫu mới ghi đè. Khi bị hạn chế bởi trạng thái combat, mẫu hướng vẫn có thể được đánh dấu đã xử lý. Máy chủ xác nhận kết quả chiến đấu bằng HP và combat event hiện có. Trace action tùy chọn dùng UUID phiên, `action.id`, `seq`, tick và ID kết quả ở trong tiến trình server. Trace không có tin hoặc trường wire riêng. Legacy, compact và thương lượng khi reconnect giữ nguyên.

## Máy chủ → client

```json
{"version":1,"type":"welcome","playerId":"123e4567-e89b-42d3-a456-426614174000","world":{"width":1280,"height":720},"tickRate":60,"snapshotRate":20,"movementAbilities":true,"meleeCombat":true}
{"version":1,"type":"snapshot","tick":18,"serverTime":1796256000000,"players":[{"id":"123e4567-e89b-42d3-a456-426614174000","x":760,"y":360,"facingAngle":0,"state":"MOVE","z":0,"dashing":false,"hp":100,"maxHp":100,"attack":{"phase":"ATTACK_ACTIVE","air":false},"lastProcessedSeq":1}],"dummy":{"id":"123e4567-e89b-42d3-a456-426614174001","x":834,"y":360,"z":0,"hp":85,"maxHp":100,"state":"IDLE"},"combatEvents":[{"type":"MELEE_HIT","id":0,"tick":17,"attackerId":"123e4567-e89b-42d3-a456-426614174000","targetId":"123e4567-e89b-42d3-a456-426614174001","damage":15,"x":832,"y":360}]}
{"version":1,"type":"pong","nonce":23,"serverTime":1796256000000}
{"version":1,"type":"error","code":"INVALID_MESSAGE"}
```

Snapshot chứa toàn bộ người chơi đang tham gia. Trường `state` giữ cặp giá trị `IDLE` và `MOVE`; dash được biểu diễn bằng `state: "MOVE"` và `dashing: true`. `z` là độ cao hữu hạn không âm, với 0 là mặt đất. `lastProcessedSeq` là sequence hướng đi/ngắm gần nhất đã dùng và bằng `-1` khi chưa xử lý input. Giá trị này có thể tăng trong khi một yêu cầu nhảy/dash đang chờ hoặc bị bỏ qua vì điều kiện gameplay. `facingAngle` tính bằng radian.

`players[]` có thêm `hp`, `maxHp` và `attack` khi đang đánh. `attack.phase` là `ATTACK_STARTUP`, `ATTACK_ACTIVE` hoặc `ATTACK_RECOVERY`. `air` là biến thể đã khóa lúc bắt đầu và `stage` là số nhịp nguyên từ 1 đến 3. Ví dụ `{"phase":"ATTACK_ACTIVE","air":true,"stage":3}` là nhịp chém đập xuống. Client hiện tại đọc snapshot cũ thiếu `stage` như nhịp 1. Client cũ vẫn đọc được snapshot và giữ cách vẽ nhịp đầu. `dummy` chứa UUID, vị trí, Z, HP và trạng thái `IDLE`, `AIRBORNE`, `STAGGER` hoặc `DEFEATED`. HP bằng 0 khi dummy gục. Snapshot đầu tiên của phiên mới đã chứa trạng thái hiện tại, kể cả nhịp combo đang vung của người khác.

`combatEvents` chứa các cú trúng kể từ lần phát snapshot trước. `id` tăng dần trong vòng đời máy chủ, `tick` là tick xảy ra hit, `x` và `y` là vị trí dummy tại thời điểm trúng, còn `damage` là HP thực tế bị trừ. Các nhịp combo tiếp tục dùng cùng định dạng, mỗi sự kiện có ID riêng. Máy chủ rút sự kiện khỏi hàng đợi khi phát snapshot và chỉ gửi sự kiện mới hơn tick join của từng phiên. Client giữ mốc ID cuối để bỏ trùng và hiển thị hiệu ứng khi đến snapshot chứa sự kiện. Hàng đợi chờ ở cả hai phía giới hạn 128 sự kiện. Client xóa hàng đợi cùng mốc ID khi mất kết nối. HP luôn đọc từ snapshot.

Phiên bản vẫn là 1. Client hiện tại gửi `JUMP` hoặc `DASH` khi `welcome` có `movementAbilities: true`, và gửi `ATTACK` khi có `meleeCombat: true`. Snapshot cũ dùng mặc định `z = 0`, `dashing = false` và thiếu dummy, HP, trạng thái chém cùng hiệu ứng trúng. Client Phase 1 và 2.1 tiếp tục đọc các trường đã biết từ máy chủ Phase 2.2.

## Phản công, parry và trạng thái gục

- `dummy.facingAngle` là hướng nhìn theo radian. `dummy.attack` chứa `phase` và `targetId` nếu người đã khóa vẫn hợp lệ. Khi socket của mục tiêu đóng, server bỏ `targetId` và giữ hướng cuối cùng. Trường `dummy.state` vẫn là `IDLE` trong startup, active và recovery để client v1 cũ đọc được snapshot. `dummy.groundSlam` tùy chọn là số giây còn lại của vòng sóng, lớn hơn 0 và tối đa 0,35.
- `players[].reaction` tùy chọn, nhận `STAGGER` hoặc `DEFEATED`. HP về 0 trong lúc gục; snapshot sau hồi phục chứa HP tối đa và vị trí spawn. Client không gửi phản ứng, HP hoặc kết quả né đòn.
- Snapshot chứa `counterattackEvents` cho đòn từ dummy sang player, dùng cùng định dạng `MELEE_HIT`, trong đó `attackerId` là ID dummy, `targetId` là ID player, và `x`, `y` là điểm player trúng đòn. `combatEvents` tiếp tục mang đòn từ player sang dummy. Hai mảng dùng chung bộ đếm ID, tổng giới hạn 128 sự kiện và bộ lọc tick join. Client mới hợp nhất theo ID trước khi bỏ trùng và hiển thị cùng mốc HP. Client Phase 2.2 bỏ qua các trường mới và vẫn nhận HP cùng hit từ player lên dummy.
- `welcome.meleeParry: true` báo hỗ trợ gửi `PARRY`. Snapshot có `players[].parry` bằng `PARRY_ACTIVE` hoặc `PARRY_RECOVERY` khi có pha tương ứng. Cooldown là trạng thái nội bộ của máy chủ. Các trường đều tùy chọn để client v1 cũ tiếp tục hoạt động.
- `parryEvents` chứa sự kiện `PARRY_SUCCESS` với cùng bộ đếm ID và giới hạn 128 sự kiện chung với hai mảng hit. `attackerId` là dummy, `targetId` là người đỡ, và `x`, `y` là vị trí dummy lúc bị đỡ. Một tiếp xúc thành công chỉ có sự kiện này. Client hợp nhất theo ID, bỏ trùng và vẽ theo tick snapshot. Hàng đợi bị xóa khi mất kết nối. Người vào muộn và kết nối lại chỉ nhận sự kiện mới hơn tick join của phiên đó. HP luôn đến từ snapshot.

```json
{"type":"PARRY_SUCCESS","id":2,"tick":210,"attackerId":"d1","targetId":"p1","x":829,"y":360}
```

## Phi kiếm

- `welcome.projectileCombat: true` cho phép client gửi `SKILL_2`. `players[].casting: true` báo pha thi triển kể cả đoạn thu chiêu. Client v1 cũ bỏ qua các trường mới. Máy chủ v1 cũ không bật khả năng này nên client mới không gửi lệnh kỹ năng.
- `projectiles` là danh sách sống tại tick snapshot, tối đa 384 mục. `id` là số nguyên không trùng trong vòng đời máy chủ, `ownerId` là UUID của player còn trong roster, `x/y/z` là vị trí, `angle` là góc radian và `life` là số giây còn lại lớn hơn 0 và tối đa 0,85. Client vào giữa trận chỉ nhận kiếm còn bay. Thông số vật lý do máy chủ chọn, và client dùng dữ liệu snapshot cùng cấu hình gốc để dựng vệt sáng.
- `projectileEvents` chứa `PROJECTILE_HIT`, cùng bộ đếm ID, lọc tick join và trần 128 sự kiện tổng cộng với melee, counterattack và parry. `projectileId` có thể không còn trong danh sách kiếm sống vì phi kiếm bị hủy khi trúng. `attackerId` là owner, `targetId` là dummy, `damage` là HP thực tế mất và `x/y/z` là tọa độ va chạm. Phi kiếm sinh rồi trúng giữa hai lần phát vẫn có sự kiện. Client hợp nhất theo ID và vẽ cùng tick chứa HP mới.

```json
{"projectiles":[{"id":3,"ownerId":"p1","x":490,"y":300,"z":0,"angle":0,"life":0.61}],"projectileEvents":[{"type":"PROJECTILE_HIT","id":9,"tick":216,"projectileId":2,"attackerId":"p1","targetId":"d1","damage":14,"x":798,"y":360,"z":0}]}
```

```json
{"version":1,"type":"snapshot","tick":182,"serverTime":1796256000000,"players":[{"id":"p1","x":757,"y":360,"facingAngle":0,"state":"MOVE","z":0,"dashing":false,"hp":80,"maxHp":100,"reaction":"STAGGER","lastProcessedSeq":7}],"dummy":{"id":"d1","x":829,"y":360,"z":0,"hp":100,"maxHp":100,"state":"IDLE","facingAngle":3.141592653589793,"attack":{"phase":"ATTACK_ACTIVE","targetId":"p1"}},"counterattackEvents":[{"type":"MELEE_HIT","id":1,"tick":181,"attackerId":"d1","targetId":"p1","damage":20,"x":762,"y":360}]}
```

| Xử lý | Điều kiện |
| --- | --- |
| `INVALID_MESSAGE` | JSON thiếu hoặc sai schema, giá trị ngoài phạm vi hoặc tin nhắn nhị phân |
| `UNSUPPORTED_VERSION`, `UNSUPPORTED_MESSAGE` | Sai phiên bản hoặc type chưa được hỗ trợ |
| `JOIN_REQUIRED`, `ALREADY_JOINED` | Gửi input/ping trước khi join hoặc join lần nữa |
| `JOIN_TIMEOUT` + close 1008 | Không join trong 5 giây |
| `RATE_LIMITED` + close 1008 | Vượt bộ giới hạn 60 tin nhắn/giây với burst 90 tin trên mỗi kết nối |
| Close 1009 | Payload WebSocket vượt 1024 byte |
| `SERVER_FULL` + close 1013 | Đã đủ 64 phiên hoặc chỗ spawn |
| Close 1001 | Máy chủ đang tắt |

Máy chủ còn gửi WebSocket control ping mỗi 15 giây và kết thúc socket nếu đến lần kiểm tra kế tiếp vẫn chưa nhận control pong. Đây là heartbeat ở tầng WebSocket và chạy độc lập với tin nhắn JSON `ping`. Socket có hơn 64 KiB dữ liệu chờ gửi cũng bị ngắt.

## Chế độ chiến đấu Phase 2.4B

- `welcome.combatMode` và `snapshot.combatMode` nhận `"PVE"` hoặc `"PVP"`. Trường thiếu được hiểu là PvE để đọc server v1 cũ. Chế độ phải trùng từ welcome đến hết phiên. Máy chủ PvP yêu cầu một trong hai subprotocol `ggd-pvp-v1` hoặc `ggd-pvp-v1-compact-1`. Yêu cầu `join` trên socket thiếu subprotocol phù hợp nhận `PVP_CLIENT_REQUIRED` và close 1008. PvE vẫn nhận client cũ.
- JSON v1 giữ nguyên lệnh, `seq`, `action.id`, kích thước tin, giới hạn lưu lượng và quyền điều khiển gắn với phiên socket. Subprotocol chỉ xác nhận client hiểu PvP. Máy chủ quyết định chế độ và mục tiêu. Runtime validation loại trường thừa như mode, ID người bị đánh, ID owner, HP, sát thương, nhịp combo hoặc xác nhận tiếp xúc do client gửi.
- Với snapshot PvP, `combatEvents` có thể chứa `MELEE_HIT` từ player sang player hoặc dummy. `parryEvents` nhận `PARRY_SUCCESS` từ tiếp xúc với attacker là player hoặc dummy, với `targetId` là player đã đỡ. `projectileEvents` có thể có mục tiêu player hoặc dummy. `counterattackEvents` vẫn dành cho đòn dummy. Các mảng PvE giữ nhóm sự kiện như các mục trên. ID sự kiện có thể trỏ đến entity vừa rời phiên giữa lúc tiếp xúc và lúc phát snapshot.
- Mọi nhóm dùng chung trần 128 sự kiện. Khi đầy, máy chủ bỏ sự kiện cũ nhất và giữ ID tăng dần. Client cũng giới hạn phản hồi chờ hiển thị và bỏ sự kiện trùng. HP, phản ứng, gục và hồi sinh tiếp tục được gửi trong snapshot đầy đủ khi mất phản hồi nhất thời do giới hạn. Client vào sau hoặc kết nối lại chỉ nhận sự kiện xảy ra sau tick join của phiên mới.

## Benchmark Phase 2.5A

Phase 2.5E dùng `attack.phase` để tìm snapshot startup đã xác nhận và ID sự kiện để đối chiếu contact với trace nội bộ. Cue thử ở mốc receipt dùng cùng snapshot legacy/compact. Action trên wire vẫn v1 và chịu thời điểm nhận của server. [Thí nghiệm PvP](benchmarks/PVP_FAIRNESS_BALANCE.md)

Load client dùng `join`, `input`, `ping`, `pong`, snapshot và subprotocol hiện có. RTT benchmark lấy chênh lệch đồng hồ monotonic quanh ping/pong cùng nonce. Kích thước ghi nhận là byte UTF-8 của payload ứng dụng. Combat event hiện không có action ID để ghép một lần gửi với kết quả trúng đòn. IPC điều khiển tiến trình benchmark hoạt động riêng với WebSocket game. [Phương pháp đo](BENCHMARK_METHODOLOGY.md)

## Admission, đóng socket và reconnect Phase 2.5B

- Tối đa 64 slot được giữ, gồm socket chờ join và player đã join. Khi hết slot, `SERVER_FULL` và close 1013 vẫn áp dụng. Tối đa 72 transport WebSocket được theo dõi đồng thời, gồm cả transport đang đóng/từ chối. Khi chạm trần transport, yêu cầu upgrade nhận HTTP 503 trước khi cấp WebSocket. Trình duyệt có thể chỉ báo close 1006 cho upgrade thất bại.
- Join hợp lệ trong 5 giây. Server vẫn dùng control ping theo chu kỳ 15 giây và kết thúc nếu tới chu kỳ tiếp theo chưa nhận pong. Player idle có thể duy trì phiên nhờ control pong. JSON ping/pong độc lập để đo RTT ứng dụng.
- Server chỉ gửi khi socket `OPEN`. Nếu đã có dữ liệu đệm, server xét `bufferedAmount + byte UTF-8 + 10` trước khi gửi và kết thúc kết nối khi vượt 64 KiB. Socket có queue rỗng được gửi một snapshot đầy đủ dù snapshot lớn hơn 64 KiB. `bufferedAmount` chỉ phản ánh hàng chờ mà `ws` quan sát, ngoài phần TCP/kernel.
- `welcome`, `error` và `pong` giữ schema v1. Với socket còn trong ngân sách gửi, frame đến theo thứ tự WebSocket. Khi socket vượt ngân sách, có thể mất phản hồi vốn chưa gửi hoặc frame còn trên đường truyền. Server dùng snapshot đầy đủ làm nguồn HP và trạng thái. Combat event có trần 128, chỉ là phản hồi hiển thị, lọc theo tick join và loại trùng theo ID ở client. Reconnect bắt đầu phiên mới, không phát lại sự kiện cũ.
- Browser tự thử lại với nominal 1,5 giây tăng gấp đôi đến 30 giây, jitter đều trong khoảng 80–100% nominal. `SERVER_FULL` hoặc close 1013 dùng nominal tối thiểu 3 giây. Snapshot hợp lệ đầu tiên reset mức retry. Client dừng retry khi gặp phản hồi/gói không tương thích hoặc khi trang bị hủy. Chỉ socket hiện tại được cập nhật phiên hay điều khiển timer.

```mermaid
sequenceDiagram
    participant C as Browser
    participant S as GameServer
    C->>S: WebSocket upgrade
    alt Đã chạm trần 72 transport
        S-->>C: HTTP 503 khi upgrade
        C->>C: Backoff lỗi kết nối tạm thời
    else 64 slot đều đang giữ
        S-->>C: SERVER_FULL rồi close 1013
        C->>C: Một timer backoff, tối thiểu 2,4 giây thực
    end
    C->>S: Kết nối và join lại sau timer
    S-->>C: Khi có slot, welcome cấp UUID mới và snapshot đầy đủ
```

## Snapshot compact Phase 2.5C

Browser đề nghị theo thứ tự `ggd-pvp-v1, ggd-pvp-v1-compact-1`. Máy chủ Phase 2.5C chọn compact khi thấy đúng token thứ hai. Máy chủ cũ dùng thứ tự đề nghị của client để chọn legacy. Máy chủ mới giữ legacy cho client chỉ biết `ggd-pvp-v1`, client PvE không có subprotocol và client chỉ đề nghị thêm khả năng chưa hỗ trợ. Các lệnh và `welcome` dùng cùng JSON v1 trên cả hai định dạng. Mỗi upgrade, kể cả khi kết nối lại, thương lượng lại từ đầu.

```mermaid
sequenceDiagram
    participant C as Browser
    participant S as GameServer
    C->>S: Upgrade, đề nghị legacy trước compact
    alt Server chọn ggd-pvp-v1-compact-1
        S-->>C: HTTP 101 với token compact
        C->>S: join v1
        S-->>C: welcome v1
        S-->>C: Snapshot s1 đầy đủ
    else Server chọn ggd-pvp-v1
        S-->>C: HTTP 101 với token legacy
        C->>S: join v1
        S-->>C: welcome v1
        S-->>C: Snapshot legacy đầy đủ
    end
```

| Khóa | Dữ liệu |
| --- | --- |
| `v`, `t` | Phiên bản `1` và loại `"s1"` |
| `k`, `s`, `m` | Tick, thời gian Unix ms, mã chế độ `0=PVE`, `1=PVP` hoặc `null` mặc định PvE |
| `p` | Tối đa 64 tuple player |
| `d` | Tuple dummy nếu có |
| `q` | Tối đa 384 tuple phi kiếm sống |
| `h`, `c`, `r`, `i` | Danh sách melee, counterattack, parry và projectile impact. Tổng tối đa 128 |

| Tuple | Vị trí từ trái sang phải |
| --- | --- |
| Player | `id, x, y, facingAngle, state, lastProcessedSeq, z, dashing, hp, maxHp, reaction, attack, parry, casting` |
| Player attack | `phase, air, stage` |
| Dummy | `id, x, y, z, hp, maxHp, state, facingAngle, attack, groundSlam` |
| Dummy attack | `phase, targetId` |
| Phi kiếm | `id, ownerId, x, y, z, angle, life` |
| Melee và counterattack | `id, tick, attackerId, targetId, x, y, damage` |
| Parry | `id, tick, attackerId, targetId, x, y` |
| Projectile impact | `id, tick, attackerId, targetId, x, y, damage, projectileId, z` |

Mã enum bắt đầu từ 0. Player state dùng `IDLE, MOVE`. Dummy state dùng `IDLE, AIRBORNE, STAGGER, DEFEATED`. Reaction dùng `STAGGER, DEFEATED`. Attack phase dùng `ATTACK_STARTUP, ATTACK_ACTIVE, ATTACK_RECOVERY`. Parry dùng `PARRY_ACTIVE, PARRY_RECOVERY`. Stage vẫn là 1–3. Boolean giữ dạng JSON boolean. Trường tuple tùy chọn dùng `null` cho dữ liệu vắng mặt. Khóa tùy chọn trong envelope có thể vắng mặt. Ép về trạng thái hiển thị mặc định vẫn do các consumer canonical hiện hành thực hiện. Vị trí, góc, timer, HP, tick và UUID giữ nguyên giá trị JSON v1.

Client đọc snapshot theo định dạng đã chọn trên socket. Codec kiểm tra phiên bản, độ dài tuple, enum và các trần danh sách, rồi dùng chung kiểm tra canonical cho HP, số hữu hạn, owner, timeline và sự kiện. Snapshot sai định dạng được xử lý như lỗi giao thức và browser dừng retry. Mỗi frame tự chứa roster, dummy, phi kiếm và các sự kiện hợp lệ cho phiên. Entity vắng mặt khỏi roster mới được bỏ theo quy tắc hiển thị hiện tại. Byte UTF-8 của từng frame đã mã hóa tiếp tục đi qua ngân sách gửi 64 KiB. Compression tắt trong cấu hình mặc định.


## Phase 3.6D

Khi chuyển focus từ gameplay xác thực sang điều khiển DOM, hoặc cửa sổ bị blur/ẩn, client xóa intent/action cục bộ và dùng input hướng 0 hiện có. Server tiếp tục nhận input theo cổng AUTH, JOIN, snapshot và ACK.

## Quan sát lỗi WebSocket

Backend phát JSON Lines process-local khi lỗi admission, thu hồi controller hoặc từ chối message. Event dùng UUID nội bộ của transport khi có, giữ nguyên frame và mã lỗi trên đường truyền. [Schema, tương quan và giới hạn](security/SECURITY_OBSERVABILITY.md)


## Phase 4.1 + Phase 5.1A

- `/play` nhận JOIN hiện hành hoặc JOIN có thêm `destination: "JADE_FOREST"`. Server đối chiếu map đang hoạt động trong catalog. `welcome.map` là `"JADE_FOREST"` khi vào Bích Lâm. Aim vẫn trong [0,1] theo kích thước từ `welcome.world`.
- Bích Lâm và Đấu trường có roster, phi kiếm và timeline sự kiện riêng. Trong Bích Lâm, sự kiện melee, parry và phi kiếm có thể tham chiếu ID runtime của quái. Khi quái hồi sinh, ID runtime đi cùng UUID thế hệ mới.
- Legacy thêm `players[].rpg = { level, mp, maxMp }` khi có dữ liệu RPG, cùng `enemies` trong Bích Lâm. Compact giữ tuple `p` dài 14 và bổ sung khóa tùy chọn `b` với tuple `[playerIndex, level, mp, maxMp]`. Khóa `e` mang tối đa bốn enemy object `{id, generation, definition, x, y, hp, maxHp, state}`. Snapshot có roster tối đa 64, phi kiếm và combat event giữ trần hiện hành.
- Sau ACK của Bích Lâm và mỗi lần cấp thưởng đã xác nhận, server gửi `character_progress` với projection chủ nhân gồm tên, level, cảnh giới, tầng, chỉ số gốc/hiệu dụng và EXP hiện có/ngưỡng kế tiếp. Giá trị EXP dùng chuỗi thập phân, ngưỡng là null tại cap. `gained` có mặt khi thông báo EXP. `skill_rejected` báo `INSUFFICIENT_MP` có giới hạn tần suất.
- Khi bấm về danh sách ở Bích Lâm, client gửi `{ version: 1, type: "leave_world" }`. Server chấp nhận từ controller đã ACK của lượt vào Bích Lâm và giải phóng thực thể theo quy trình sở hữu. Mất transport vẫn đi theo retention/resume và yêu cầu ACK mới. Lượt resume dùng cùng lựa chọn đích.
- Client vào Đấu trường bằng JOIN cũ vẫn dùng subprotocol và control frame cũ. Client gửi input hành động, aim và sequence. EXP, cấp và thuộc tính lấy từ server.

## Phase 4.2 + Phase 5.2

- `ggd-auth-character-v1-compact-quests-1` là subprotocol opt-in cho control frame nhiệm vụ. Snapshot `s1`, AUTH, JOIN, ACK, renewal và leave dùng định dạng trước đó. Các subprotocol cũ vẫn được phục vụ và chỉ nhận frame mà chúng hỗ trợ.
- Sau ACK ở Bích Lâm, server đọc nhật ký theo chủ nhân và gửi `{ version: 1, type: "quest_state", journal }`. Mỗi dòng chứa `id`, `state` và mảng `counts` theo thứ tự mục tiêu. Tối đa ba dòng cho catalog hiện tại. `state` là `AVAILABLE`, `ACTIVE`, `READY` hoặc `COMPLETED`.
- `quest_action` gồm `version`, `type`, `requestId` số nguyên không âm, `operation` và `target`. `interact` chấp nhận ID tương tác hợp lệ. `accept` và `turn_in` có thêm `quest`. Gói chỉ mang ý định và các ID catalog. Server lấy nhân vật, bản đồ, vị trí và controller từ phiên đang hoạt động.
- Phản hồi trực tiếp kèm `requestId` để giao diện ghép đúng yêu cầu. `quest_state.target` mở đối thoại khi tương tác hợp lệ và vẫn trong phạm vi. `quest_rejected.reason` là `DENIED`, `BUSY` hoặc `UNAVAILABLE`. Cập nhật tiến độ quái và đồng bộ sau ACK dùng `quest_state` ngoài snapshot. EXP đã xác nhận dùng `character_progress` sẵn có.
- Server kiểm phạm vi, đường nhìn, cao độ, HP và lease/controller tại cổng tương tác. Lượt đọc lại sau resume hoặc vào mới lấy trạng thái đã commit. Client cũ vẫn nhận EXP quái theo luật cũ.

## Accelerated Package 03

- Subprotocol `ggd-auth-character-v1-compact-inventory-1` mang control frame túi đồ và hỗ trợ quest control đã có. Legacy và compact cũ giữ định dạng trước. Snapshot `s1` và các cổng AUTH, JOIN, ACK, renewal, leave giữ schema hiện hành.
- `inventory_action` gồm `version: 1`, `type`, UUID `requestId` và `operation`. `pickup` mang `dropId`. `equip`, `unequip` và `use` mang `itemId`. `move` thêm `to` trong [0,29]. `starter` không kèm trường hành động khác. Server lấy quyền, chủ, vị trí và map từ controller đang hoạt động.
- `inventory_state` gửi view sau ACK và sau khi mutation/loot đã commit. View gồm tối đa 30 ô túi, 3 món trang bị, số dư chuỗi BIGINT, trạng thái hành trang và tối đa 48 vật rơi còn hiệu lực của riêng chủ. Mỗi vật rơi gồm ID, code, số lượng, X/Y và thời điểm hết hạn. Frame nhặt thành công có thể kèm `acquired`. Phản hồi trực tiếp có `requestId`. `inventory_rejected` dùng `DENIED`, `FULL`, `COOLDOWN`, `FULL_RESOURCE`, `BUSY` hoặc `UNAVAILABLE`.
- Gửi lại cùng UUID và payload sẽ đọc biên nhận đã commit nếu có. UUID đã dùng với payload khác bị từ chối. Hiệu lực đan chỉ được áp dụng trên thực thể runtime đủ điều kiện. Các chỉ số hiệu dụng tiếp tục được gửi qua `character_progress`.

## Package 03B · Cửa hàng NPC

- Control frame cửa hàng dùng subprotocol `ggd-auth-character-v1-compact-inventory-1` sau ACK tại Bích Lâm. Tất cả frame cửa hàng có `version: 1` và `shop: "moc-linh-supplies"`. Snapshot, legacy và các subprotocol compact cũ giữ nguyên. Catalog gửi theo yêu cầu, ngoài luồng snapshot.
- `shop_open` và `shop_close` chỉ mang `version`, `type` và `shop`. Mở hợp lệ trả `shop_catalog` gồm `available` và `products`. Mỗi sản phẩm có `item`, `unitPrice` dạng chuỗi thập phân, `maxQuantity` và tùy chọn `minLevel`. `shop_closed` báo `DENIED` khi từ chối mở hoặc mất phạm vi. Đóng chủ động hủy quyền mua của lượt mở. Mất controller cũng hủy lượt mở.
- `shop_buy` và `shop_status` thêm `requestId` UUID, `item` và `quantity` số nguyên. Client dùng cùng UUID và thông số cho một lượt mua. Mua cần lượt mở hiện tại, controller hợp lệ, tồn tại sản phẩm, cấp và số lượng phù hợp, đủ ví và túi. Status chỉ đối chiếu biên nhận của nhân vật đang điều khiển tại Bích Lâm và có thể dùng ngoài phạm vi NPC. Frame sai schema bị từ chối với `INVALID_SHOP_ACTION` theo quy tắc lỗi gameplay.
- `shop_result` ghép theo `requestId`. `status: "committed"` trả `item`, `quantity` và `total` dạng chuỗi thập phân theo biên nhận, sau `inventory_state` của chính nhân vật. `status: "rejected"` trả `reason` là `DENIED`, `INVALID_PRODUCT`, `INVALID_QUANTITY`, `LEVEL_REQUIRED`, `FUNDS`, `FULL`, `CONFLICT`, `BUSY`, `UNCONFIRMED` hoặc `NO_RECEIPT`. `NO_RECEIPT` chỉ ra lượt tra cứu đã hoàn tất mà chưa có biên nhận. Sau đó client có thể gửi lại lệnh mua cùng UUID nếu người chơi xác nhận.
- Frame cửa hàng đi qua giới hạn kích thước, tốc độ và backpressure hiện hành. Thông số tiền, vị trí và chủ sở hữu lấy từ server. [Biên nhận và kiểm chứng](design/NPC_SHOP_ECONOMY.md)

## Package 04 · Tu luyện

- Với `ggd-auth-character-v1-compact-inventory-1`, máy chủ gửi `cultivation_state` sau ACK ở Bích Lâm, sau mở Linh Đài và khi có kết quả đã commit. Các frame dùng `version: 1`. `view` gồm `config`, `current: { realm, stage }`, `unlocked` là mảng ID kinh mạch và `next` chứa `next: { realm, stage }`, `major`, `costs: { level, herb, core, stones }` và `gain: { maxHp, maxMp, attack, defense }`. `stones` là chuỗi thập phân. `next: null` biểu thị Kim Đan 9.
- `cultivation_open` và `cultivation_close` chỉ có `type` và `version`. Mở thành công trả state kèm `opened: true`. `cultivation_closed` báo mở bị từ chối hoặc rời phạm vi. Mất controller đóng lượt tương tác.
- `cultivation_advance` và `cultivation_status` thêm `requestId` UUID, `config: 1` và `source: { realm, stage }`. Máy chủ tự suy ra đích, kiểm lượt mở, phạm vi, an toàn chiến đấu và điều kiện PostgreSQL. Status đọc đúng biên nhận của nhân vật đang điều khiển, kể cả ngoài phạm vi Linh Đài. Sai schema trả `INVALID_CULTIVATION_ACTION`.
- `cultivation_result` trả `requestId` và `status: "committed"` với `destination` của biên nhận. `inventory_state`, `character_progress` với mã cảnh giới tùy chọn `realmCode`, và `cultivation_state` mang trạng thái hiện tại. `status: "rejected"` có `reason` là `DENIED`, `QUEST`, `LEVEL`, `MATERIALS`, `FUNDS`, `STALE`, `MAXIMUM`, `CONFLICT`, `BUSY`, `UNCONFIRMED` hoặc `NO_RECEIPT`. Khi gửi lại một lượt, giữ nguyên UUID và nguồn.
- Snapshot combat giữ cấu trúc cũ. Các chỉ số hiệu dụng đã cập nhật xuất hiện qua trường vitals sẵn có và kết quả mô phỏng. [Quy tắc và kiểm chứng](design/CULTIVATION_REALM_PROGRESSION.md)

## Package 05 · Hệ phái và hiệu ứng

- `ggd-auth-character-v1-compact-classes-1` hỗ trợ toàn bộ control frame của subprotocol inventory và mã vật phẩm hành trang mới. Pháp Tu và Trận Sư cần subprotocol này và JOIN Bích Lâm. Kiếm Tu vẫn có thể dùng legacy/compact và các subprotocol nhiệm vụ/túi cũ. AUTH, JOIN và ACK giữ định dạng.
- `character_progress.progress.classCode` là mã catalog của nhân vật. Client tiếp tục gửi `ATTACK` và `SKILL_2` trong khung input. Server ánh xạ theo hệ phái. Class, giá trị MP, hồi chiêu, sát thương và geometry không có trong thao tác client.
- Snapshot compact `s1` thêm khóa tùy chọn `a`, tương ứng `classCombat` trong JSON legacy. Trường `players` có ID chủ, class, `primaryMs`, `skillMs` và `shielded`. `bolts` tham chiếu ID đạn trong `q` và loại `bolt` hoặc `blast`. `fields` và `flashes` mang tọa độ server và thời gian còn lại. Địch có `slowMs` tùy chọn. Các tuple combat hiện có giữ arity. Renderer dùng snapshot đã trì hoãn cho vị trí/hiệu ứng, và snapshot mới nhất cho cooldown HUD.
- Pháp Tu và Trận Sư dùng cùng sequence, cửa sổ input, ACK, lease, giới hạn gửi và backpressure hiện hành. Đòn kết liễu đi qua cùng cổng thưởng và ledger. [Cấu hình và luồng chơi](design/CHARACTER_CLASSES_COMBAT.md)

## Package 06 · Vùng và cổng

Client có cổng thương lượng `ggd-auth-character-v1-compact-world-1` trên `/play`. `welcome.map` báo vùng hiện tại. Snapshot compact bổ sung `w` là mã vùng và có thể có `phase` hoặc `warning` trên thực thể quái. `warning` gồm `kind`, `radius`, `remainingMs` và lấy tâm từ tọa độ quái. Thông điệp thế giới giữ `version: 1`.

* `map_travel` mang `portal` và `generation`, khởi đầu là 0. Client chỉ gửi ID cổng.
* `map_transition` mang `map`, `generation` tăng một và `afterTick`. Client bỏ snapshot khác vùng hoặc tick ≤ mốc đó. Lượt truyền snapshot đầu mới được nối với `initial_sync` UUID/tick hiện hành.
* Máy chủ chỉ mở lại controller và gửi `map_ready` cùng thế hệ khi nhận `sync_ack` hợp lệ. Lệnh input, quest, inventory, shop và tu luyện mang thế hệ mới. ACK sai giữ controller ở trạng thái đồng bộ đến khi ACK hợp lệ hoặc hết thời hạn. `travel_rejected` mang `reason` thuộc DENIED, POSITION_OR_COMBAT, BUSY, LOCKED hoặc UNAVAILABLE.
* Client Arena và các capability Bích Lâm cũ tiếp tục dùng định dạng trước, giới hạn ở nội dung tương ứng. Resume vào vùng mới đòi capability thế giới. Trạng thái loot gửi theo map hiện tại. Dữ liệu tĩnh của vùng, cổng, địa hình và NPC nằm trong bundle.

[Vòng đời map, checkpoint và boss](design/WORLD_EXPANSION_BOSS_SYSTEM.md)
