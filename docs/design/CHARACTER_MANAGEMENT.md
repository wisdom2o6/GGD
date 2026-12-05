# Quản lý và quyền sở hữu nhân vật Phase 3.4

## Môi trường và dữ liệu

PostgreSQL 18.6 ở `127.0.0.1:5432` dùng `ggd_dev` cho phát triển và `ggd_test` cho test và benchmark. `.env.local` được Git bỏ qua. Lần kiểm tra hiện tại có sáu migration đã áp dụng và không còn pending. Test và benchmark tạo schema riêng trên đích test. Chrome headless tạo một nhân vật trên tài khoản thử mới ở đích dev và đọc lại sau khi khởi động lại backend.

| Bảng | Cột nguồn | Vai trò |
| --- | ---: | --- |
| `accounts` | 7 | Chủ sở hữu và trạng thái tài khoản |
| `auth_sessions` | 6 | Phiên còn hiệu lực hoặc đã bị thu hồi |
| `character_classes` | 4 | Hệ phái và mô tả |
| `realms` | 5 | Cảnh giới, thứ hạng và tầng tối đa |
| `maps` | 7 | Mã arena, kích thước, loại và trạng thái |
| `characters` | 14 | Nhân vật, chủ sở hữu, tiến trình và dữ liệu vị trí lưu |
| `character_stats` | 8 | Chỉ số gốc, khóa theo Character ID |

Khóa ngoại `characters.account_id` trỏ tới account. `character_stats.character_id` vừa là khóa chính vừa trỏ tới nhân vật. Lịch sử migration là bảng kỹ thuật riêng ngoài 51 cột. [Từ điển học thuật](ACADEMIC_SOURCE_REFERENCE.md) · [Schema PostgreSQL](POSTGRESQL_FOUNDATION.md)

## Profile phát triển

Bật tạo nhân vật với `CHARACTER_PROFILE=development` ở backend. Chính sách name/quota, hệ phái khả dụng và bộ chỉ số dưới đây đang chờ duyệt cho sản phẩm. Mặc định API vẫn trả catalog và roster cho phiên hợp lệ, còn POST trả 503 `CHARACTER_PROFILE_DISABLED`. Nhân vật Kiếm Tu đã tồn tại có thể vào arena nếu qua kiểm tra admission.

- Tối đa ba nhân vật mỗi account. Tên dài 3–32 Unicode code point sau NFC, bỏ khoảng trắng ở hai đầu và gộp chuỗi dấu cách ASCII ở giữa. Tên bắt đầu bằng chữ, hỗ trợ dấu tổ hợp, chữ số Unicode và các dấu cách, gạch nối, nháy đơn giữa các nhóm ký tự. PostgreSQL dùng collation `C` và so sánh phân biệt hoa thường cho unique toàn hệ thống.
- Kiếm Tu (`SWORD_CULTIVATOR`) là hệ phái duy nhất được tạo và vào arena. Catalog vẫn có Pháp Tu (`SPELL_CULTIVATOR`) và Trận Sư (`FORMATION_MASTER`). Catalog cảnh giới gồm Luyện Khí (`QI_REFINING`), Trúc Cơ (`FOUNDATION_ESTABLISHMENT`) và Kim Đan (`GOLDEN_CORE`).
- Server khởi tạo HP 100, MP 100, attack 10, defense 5, critical rate 0, critical damage 1,5 và move speed 350 từ cấu hình tốc độ chạy trên mặt đất của `Player`. Cấp 1, kinh nghiệm 0, Luyện Khí tầng 1 và version 0. Realm và map tra theo mã, class ID được kiểm ngược về mã. Arena `COMBAT_ARENA` phải active, thuộc loại `ARENA` và đúng kích thước world 1280 × 720. Tọa độ lưu ban đầu theo vị trí spawn đầu tiên `(320, 252)`.
- Gameplay vẫn spawn theo slot với cấu hình `Player` hiện hành. Chỉ số ở PostgreSQL phục vụ đọc thuộc tính. HP/MP runtime bền vững, tính defense/crit, XP và progression cần thiết kế và duyệt ở các pha sau.

## Tạo, truy vấn và chọn

`CharacterService` chuyển DB row thành DTO công khai. Account lấy từ JWT đã xác minh và session DB còn hiệu lực. Danh sách và chi tiết luôn lọc theo account. Kinh nghiệm BIGINT đi dưới dạng chuỗi thập phân. [Hợp đồng HTTP](CHARACTER_API.md)

Tạo nhân vật chạy trong một transaction. Advisory lock theo account tuần tự hóa các POST cạnh tranh. Sau đó khóa account bằng `FOR SHARE` rồi khóa session bằng `FOR SHARE`, theo cùng thứ tự account → session với refresh. Kiểm lại account/session, hạn JWT, đếm roster, khóa và kiểm các catalog dùng để khởi tạo. INSERT nhân vật và stats dùng cùng connection. Ghi stats lỗi làm rollback cả hai. Unique tại DB phân xử hai account đăng ký cùng tên. Giới hạn thời gian của pool và statement áp dụng cho cả lúc đợi khóa. Mỗi POST có tối đa một transaction.

Tạo nhân vật giới hạn tám lượt mỗi account trong 60 giây, lưu tối đa 4.096 khóa rate limit trong tiến trình. Character HTTP và JOIN chia sẻ ngân sách hai tác vụ trước pool bốn connection. Auth HTTP, AUTH, renewal và batch tiếp tục dùng các giới hạn Phase 3.3. DB bận hoặc lỗi trả lỗi có mã an toàn. Kết nối đóng sẽ hủy quyền áp dụng kết quả. Query đã gửi vẫn tính vào ngân sách cho đến khi trả kết quả hoặc hết deadline DB.

## Binding runtime

`AUTH → JOIN → WELCOME → snapshot → initial_sync → sync_ack`.

JOIN kiểm owner và session theo khóa thật, yêu cầu stats, realm stage hợp lệ, hệ phái và arena đủ điều kiện. Một kết nối chỉ có một JOIN đang chạy. Sau truy vấn, server kiểm lại cùng đối tượng kết nối và context xác thực, socket còn mở, hạn JWT/session, lease và deadline admission. Kết quả đến muộn sau disconnect, logout hoặc shutdown bị bỏ. Runtime registry dùng một đối tượng controller làm thế hệ, cùng tham chiếu ở hai index theo account và Character ID. Cleanup chỉ xóa entry khi thế hệ còn khớp. Quyền độc quyền áp dụng trong một tiến trình authoritative.

Socket, session ID, account ID, Character ID, thế hệ controller và Runtime Player UUID phục vụ các vai trò riêng. World, projectile, input và combat snapshot tiếp tục dùng Runtime Player UUID. SQL chạy ở HTTP, admission hoặc timer revalidation, bên ngoài simulation và snapshot fan-out.

Simulation chạy 60 Hz, snapshot 20 Hz, input định kỳ 30 Hz, với cổng gửi sớm có giới hạn và nội suy 100 ms. Server giữ 64 slot phiên, 72 transport WebSocket và cơ chế backpressure theo socket hiện có.

Renewal cùng account và cùng session giữ controller, UUID, HP, vị trí, combat state, sequence và quyền sở hữu projectile. Logout gọi thu hồi sau commit. Batch kiểm phiên khoảng 4–5 giây, giới hạn cứng 10 giây tính từ lúc bắt đầu lần đọc hợp lệ gần nhất. Reconnect AUTH và tra quyền lại. Từ Phase 3.5B, có thể giữ entity và UUID khi còn grace. Cả fresh và resume đều đồng bộ full snapshot và bắt đầu sequence controller mới. Client giữ selection trong bộ nhớ, xóa khi đổi danh tính hoặc logout. [Giao thức WebSocket](../NETWORK_PROTOCOL.md)

Phase 3.5A đã thêm CAS vị trí. Phase 3.5B thêm rebind cùng entity trong grace và giữ ranh giới final save, recovery và BR58 ngoài grace cho các pha sau. [Ma trận truy vết](REQUIREMENTS_TRACEABILITY.md) · [Vòng đời Phase 3.5B](CHARACTER_RESUME.md)
