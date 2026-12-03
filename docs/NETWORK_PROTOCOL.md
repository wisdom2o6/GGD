# Giao thức WebSocket v1

Mỗi WebSocket text message chứa một JSON object với `version: 1` và `type`. Kết nối mới gửi `join` trong 5 giây. Mỗi phiên đã join có một UUID do máy chủ cấp. Thời gian `serverTime` tính bằng mili giây Unix và `tick` đếm bước mô phỏng từ khi máy chủ bắt đầu chạy.

## Client → máy chủ

| Type | Ví dụ | Hành vi |
| --- | --- | --- |
| `join` | `{"version":1,"type":"join"}` | Thêm người chơi vào đấu trường chung |
| `input` | `{"version":1,"type":"input","seq":0,"move":{"x":1,"y":0},"aim":{"x":0.5,"y":0.5}}` | Gửi hướng di chuyển và điểm chuột đã chuẩn hóa theo đấu trường |
| `ping` | `{"version":1,"type":"ping","nonce":23}` | Yêu cầu phản hồi `pong` để đối chiếu theo nonce |

`seq` và `nonce` là số nguyên an toàn không âm. `move.x` và `move.y` là số hữu hạn trong khoảng `[-1, 1]`. Máy chủ chuẩn hóa độ dài hướng đi. Hai thành phần `aim` là số hữu hạn trong khoảng `[0, 1]`. Cả hai vector chỉ có hai trường `x` và `y`.

`input` có thể kèm một yêu cầu nhảy, dash hoặc đánh thường.

```json
{"version":1,"type":"input","seq":1,"move":{"x":0,"y":0},"aim":{"x":0.65,"y":0.5},"action":{"id":0,"type":"ATTACK"}}
```

`action` có đúng hai trường. `id` là số nguyên an toàn không âm, tăng dần trong phiên và dùng chung cho `JUMP`, `DASH` và `ATTACK`. Trình duyệt tạo yêu cầu khi nhấn phím lần đầu hoặc bấm chuột trái, giữ yêu cầu chưa gửi trong hàng đợi và bỏ yêu cầu quá 500 ms hoặc khi ngắt kết nối. Hướng ngắm của cú đánh lấy từ gói chứa `ATTACK` và được khóa khi bắt đầu startup. Client không gửi ID mục tiêu, xác nhận hit, phạm vi hoặc sát thương.

Máy chủ bỏ gói có `seq` trùng hoặc cũ. Gói hợp lệ vẫn cập nhật hướng đi/ngắm nếu `action.id` đã dùng hoặc cũ hơn. Yêu cầu mới được lấy theo thứ tự, tối đa một yêu cầu mỗi tick, sau đó có thể chờ trong bộ đệm thao tác 0,15 giây. Một yêu cầu mới thay thế thao tác chưa thực hiện trong bộ đệm theo hành vi của nguyên mẫu. Gói di chuyển tiếp theo giữ yêu cầu đang chờ. Yêu cầu quá 500 ms kể từ khi máy chủ nhận sẽ hết hạn. Sau 500 ms thiếu input mới, hướng đi về 0 và vận tốc tự do giảm theo ma sát. Cú nhảy hoặc dash đã bắt đầu tiếp tục theo mô phỏng. Các trường ngoài schema như tốc độ dash, độ cao nhảy, HP hoặc sát thương bị từ chối.

## Máy chủ → client

```json
{"version":1,"type":"welcome","playerId":"123e4567-e89b-42d3-a456-426614174000","world":{"width":1280,"height":720},"tickRate":60,"snapshotRate":20,"movementAbilities":true,"meleeCombat":true}
{"version":1,"type":"snapshot","tick":18,"serverTime":1796256000000,"players":[{"id":"123e4567-e89b-42d3-a456-426614174000","x":760,"y":360,"facingAngle":0,"state":"MOVE","z":0,"dashing":false,"hp":100,"maxHp":100,"attack":{"phase":"ATTACK_ACTIVE","air":false},"lastProcessedSeq":1}],"dummy":{"id":"123e4567-e89b-42d3-a456-426614174001","x":834,"y":360,"z":0,"hp":85,"maxHp":100,"state":"IDLE"},"combatEvents":[{"type":"MELEE_HIT","id":0,"tick":17,"attackerId":"123e4567-e89b-42d3-a456-426614174000","targetId":"123e4567-e89b-42d3-a456-426614174001","damage":15,"x":832,"y":360}]}
{"version":1,"type":"pong","nonce":23,"serverTime":1796256000000}
{"version":1,"type":"error","code":"INVALID_MESSAGE"}
```

Snapshot chứa toàn bộ người chơi đang tham gia. Trường `state` giữ cặp giá trị `IDLE` và `MOVE`; dash được biểu diễn bằng `state: "MOVE"` và `dashing: true`. `z` là độ cao hữu hạn không âm, với 0 là mặt đất. `lastProcessedSeq` là sequence hướng đi/ngắm gần nhất đã dùng và bằng `-1` khi chưa xử lý input. Giá trị này có thể tăng trong khi một yêu cầu nhảy/dash đang chờ hoặc bị bỏ qua vì điều kiện gameplay. `facingAngle` tính bằng radian.

`players[]` có thêm `hp`, `maxHp` và `attack` khi đang đánh. `attack.phase` là `ATTACK_STARTUP`, `ATTACK_ACTIVE` hoặc `ATTACK_RECOVERY`; `air` xác định cấu hình nhịp chém. `dummy` chứa UUID, vị trí, Z, HP và trạng thái `IDLE`, `AIRBORNE`, `STAGGER` hoặc `DEFEATED`. HP bằng 0 khi dummy gục. Snapshot đầu tiên của phiên mới đã chứa trạng thái hiện tại.

`combatEvents` chứa các cú trúng kể từ lần phát snapshot trước. `id` tăng dần trong vòng đời máy chủ, `tick` là tick xảy ra hit, `x` và `y` là vị trí dummy tại thời điểm trúng, còn `damage` là HP thực tế bị trừ. Máy chủ rút sự kiện khỏi hàng đợi khi phát snapshot và chỉ gửi sự kiện mới hơn tick join của từng phiên. Client giữ mốc ID cuối để bỏ trùng và hiển thị hiệu ứng khi đến snapshot chứa sự kiện. Hàng đợi chờ ở cả hai phía giới hạn 128 sự kiện. Client xóa hàng đợi cùng mốc ID khi mất kết nối. HP luôn đọc từ snapshot.

Phiên bản vẫn là 1. Client hiện tại gửi `JUMP` hoặc `DASH` khi `welcome` có `movementAbilities: true`, và gửi `ATTACK` khi có `meleeCombat: true`. Snapshot cũ dùng mặc định `z = 0`, `dashing = false` và thiếu dummy, HP, trạng thái chém cùng hiệu ứng trúng. Client Phase 1 và 2.1 tiếp tục đọc các trường đã biết từ máy chủ Phase 2.2.

## Phản công và trạng thái gục

- `dummy.facingAngle` là hướng nhìn theo radian. `dummy.attack` chứa `phase` và `targetId` nếu người đã khóa vẫn hợp lệ. Khi socket của mục tiêu đóng, server bỏ `targetId` và giữ hướng cuối cùng. Trường `dummy.state` vẫn là `IDLE` trong startup, active và recovery để client v1 cũ đọc được snapshot.
- `players[].reaction` tùy chọn, nhận `STAGGER` hoặc `DEFEATED`. HP về 0 trong lúc gục; snapshot sau hồi phục chứa HP tối đa và vị trí spawn. Client không gửi phản ứng, HP hoặc kết quả né đòn.
- Snapshot chứa `counterattackEvents` cho đòn từ dummy sang player, dùng cùng định dạng `MELEE_HIT`, trong đó `attackerId` là ID dummy, `targetId` là ID player, và `x`, `y` là điểm player trúng đòn. `combatEvents` tiếp tục mang đòn từ player sang dummy. Hai mảng dùng chung bộ đếm ID, tổng giới hạn 128 sự kiện và bộ lọc tick join. Client mới hợp nhất theo ID trước khi bỏ trùng và hiển thị cùng mốc HP. Client Phase 2.2 bỏ qua các trường mới và vẫn nhận HP cùng hit từ player lên dummy.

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
