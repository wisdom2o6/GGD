# Kiến trúc Phase 1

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
| `src/client/network/NetworkClient.ts` | Kết nối native WebSocket, gửi input 30 Hz, nhận snapshot, báo trạng thái và thử lại sau khi mất kết nối |
| `src/server/GameServer.ts` | Quản lý socket, kiểm tra giao thức, điều phối tick và snapshot, ghi log, đóng kết nối khi dừng |
| `src/server/GameWorld.ts` | Spawn, despawn, giữ input mới nhất và mô phỏng di chuyển bằng `Player.updateMovement` |
| `src/shared/` | Entity, toán, cấu hình và giao thức JSON |

Online dùng đấu trường 1280 × 720 đơn vị. Client thu phóng theo tỉ lệ và căn giữa đấu trường khi viewport thay đổi. Máy chủ chạy tick cố định 60 Hz và gửi snapshot đầy đủ 20 Hz. Cấu hình mặc định nằm trong `src/shared/config.ts`; `startGameServer` nhận `tickRate` và `snapshotRate` khi cần khởi tạo với tần số khác. Khi event loop trễ, máy chủ bù tối đa năm bước mỗi lần và gửi snapshot mới nhất nếu đến hạn.

Client vẽ nhân vật của mình theo snapshot mới nhất và nội suy nhân vật từ xa theo thời điểm nhận snapshot. Mục tiêu nội suy chậm hai chu kỳ snapshot, khoảng 100 ms với cấu hình mặc định. Roster trên màn hình lấy từ snapshot mới nhất để người vào và rời đấu trường xuất hiện hoặc biến mất kịp thời.
