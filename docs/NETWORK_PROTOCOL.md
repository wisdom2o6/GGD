# Giao thức WebSocket v1

Mỗi WebSocket text message chứa một JSON object với `version: 1` và `type`. Kết nối mới gửi `join` trong 5 giây. Mỗi phiên đã join có một UUID do máy chủ cấp. Thời gian `serverTime` tính bằng mili giây Unix và `tick` đếm bước mô phỏng từ khi máy chủ bắt đầu chạy.

## Client → máy chủ

| Type | Ví dụ | Hành vi |
| --- | --- | --- |
| `join` | `{"version":1,"type":"join"}` | Thêm người chơi vào đấu trường chung |
| `input` | `{"version":1,"type":"input","seq":0,"move":{"x":1,"y":0},"aim":{"x":0.5,"y":0.5}}` | Gửi hướng di chuyển và điểm chuột đã chuẩn hóa theo đấu trường |
| `ping` | `{"version":1,"type":"ping","nonce":23}` | Yêu cầu phản hồi `pong` để đối chiếu theo nonce |

`seq` và `nonce` là số nguyên an toàn không âm. `move.x` và `move.y` là số hữu hạn trong khoảng `[-1, 1]`. Máy chủ chuẩn hóa độ dài hướng đi. Hai thành phần `aim` là số hữu hạn trong khoảng `[0, 1]`. Cả hai vector chỉ có hai trường `x` và `y`.

Máy chủ dùng input hợp lệ mới nhất cho từng người chơi. Sequence trùng hoặc cũ bị bỏ qua. Sau 500 ms không có input mới, máy chủ đưa hướng di chuyển về 0 và vận tốc giảm theo ma sát. Tin nhắn có trường ngoài schema, ví dụ `hp`, tọa độ nhân vật hay lệnh tấn công, bị từ chối.

## Máy chủ → client

```json
{"version":1,"type":"welcome","playerId":"123e4567-e89b-42d3-a456-426614174000","world":{"width":1280,"height":720},"tickRate":60,"snapshotRate":20}
{"version":1,"type":"snapshot","tick":12,"serverTime":1796256000000,"players":[{"id":"123e4567-e89b-42d3-a456-426614174000","x":322.5,"y":252,"facingAngle":0.33,"state":"MOVE","lastProcessedSeq":0}]}
{"version":1,"type":"pong","nonce":23,"serverTime":1796256000000}
{"version":1,"type":"error","code":"INVALID_MESSAGE"}
```

Snapshot chứa toàn bộ người chơi đang tham gia. Trạng thái di chuyển là `IDLE` hoặc `MOVE`. `lastProcessedSeq` là sequence gần nhất đã được dùng ở một tick và bằng `-1` khi chưa xử lý input. `facingAngle` tính bằng radian.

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
