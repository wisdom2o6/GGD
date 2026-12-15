# Lộ trình triển khai schema PostgreSQL của WQL

Lát cắt Phase 3 dùng bảy bảng trong §2.2.7 của báo cáo. Các bảng này tạo thành tập đóng theo khóa ngoại cho account, phiên xác thực, dữ liệu hệ phái/cảnh giới, bản đồ, nhân vật và chỉ số. [Từ điển nguồn](ACADEMIC_SOURCE_REFERENCE.md) giữ nguyên mọi tên trường, kiểu, mặc định, PK/FK/UK/NN/CHECK và IDX, kể cả 48 bảng về sau.

Phase 3.1 đã áp dụng tập bảy bảng với 51 cột gốc, sáu FK và hai index account_id. Các ràng buộc triển khai bổ sung được ghi riêng. [Nền PostgreSQL và cách tái lập](POSTGRESQL_FOUNDATION.md)

## Schema Phase 3 đã rà soát

| Thứ tự phụ thuộc | Bảng | Khóa và ràng buộc nghiệp vụ chính từ nguồn |
| --- | --- | --- |
| 1 | [`accounts`](ACADEMIC_SOURCE_REFERENCE.md#accounts) | PK UUID. `username VARCHAR(32)`, `email VARCHAR(254)` đều UK và NN. `password_hash TEXT NN`, `status VARCHAR(20)` mặc định ACTIVE, timestamp tạo/sửa. |
| 1 | [`character_classes`](ACADEMIC_SOURCE_REFERENCE.md#character_classes) | PK INTEGER, `code VARCHAR(32) UK NN`, `name VARCHAR(64) NN`, `description TEXT NULL`. |
| 1 | [`realms`](ACADEMIC_SOURCE_REFERENCE.md#realms) | PK INTEGER, `code VARCHAR(32) UK NN`, `name VARCHAR(64) NN`, `rank_order INTEGER UK CHECK > 0`, `max_stage INTEGER CHECK > 0`. |
| 1 | [`maps`](ACADEMIC_SOURCE_REFERENCE.md#maps) | PK UUID, `code VARCHAR(32) UK`, `name VARCHAR(100) NN`, `width/height INTEGER CHECK > 0`, `map_type VARCHAR(24) NN`, `is_active BOOLEAN DEFAULT TRUE`. |
| 2 | [`auth_sessions`](ACADEMIC_SOURCE_REFERENCE.md#auth_sessions) | PK UUID, `account_id UUID FK IDX`, `refresh_token_hash TEXT UK NN`, `expires_at TIMESTAMPTZ NN`, `revoked_at TIMESTAMPTZ NULL` và timestamp tạo. |
| 2 | [`characters`](ACADEMIC_SOURCE_REFERENCE.md#characters) | PK UUID. `account_id UUID FK IDX`, `class_id INTEGER FK`, `realm_id INTEGER FK`, `map_id UUID FK`; `name VARCHAR(32) UK NN`. `level INTEGER DEFAULT 1`, `experience BIGINT DEFAULT 0`, `realm_stage INTEGER DEFAULT 1`, `saved_x/saved_y DOUBLE PRECISION NN`, `version INTEGER DEFAULT 0` và timestamp tạo/sửa. |
| 3 | [`character_stats`](ACADEMIC_SOURCE_REFERENCE.md#character_stats) | `character_id UUID PK FK`, `base_hp INTEGER > 0`, `base_mp/base_attack/base_defense INTEGER >= 0`, `critical_rate NUMERIC(5,4) DEFAULT 0`, `critical_damage NUMERIC(6,3) DEFAULT 1.5`, `move_speed DOUBLE PRECISION > 0`. |

```mermaid
erDiagram
    accounts ||--o{ auth_sessions : "account_id"
    accounts ||--o{ characters : "account_id"
    character_classes ||--o{ characters : "class_id"
    realms ||--o{ characters : "realm_id"
    maps ||--o{ characters : "map_id"
    characters ||--|| character_stats : "character_id"
```

Các FK trên trỏ vào khóa `id` của bảng cha. `character_stats.character_id` vừa là PK vừa là FK nên bảo đảm tối đa một bộ chỉ số. Đề xuất tạo `characters` và `character_stats` trong một giao dịch để bảo đảm cả hai cùng có mặt. `spawn_points` tham chiếu `maps`, và ví tham chiếu `characters`, nên hai bảng con này nằm ngoài tập đóng. Bản đồ của arena thử nghiệm có thể được seed với kích thước đang chạy sau khi duyệt mã, loại bản đồ và bản ghi khởi tạo. World sản phẩm 2400 × 2400 vẫn theo FR45.

### Quy tắc triển khai cần duyệt

- Dùng các UK và hai IDX `auth_sessions.account_id`, `characters.account_id` như nguồn. Chọn chuẩn hóa Unicode, chữ hoa/thường, khoảng trắng và cách phân biệt username có dạng email trước khi chốt unique enforcement. Duyệt cách an toàn để bảo đảm FK bắt buộc theo ERD/BR ở các cột nguồn chỉ ghi FK, NOT NULL cho trường version và chỉ số cần có, quy tắc xóa/liên kết khi account đóng và chỉ mục bổ sung dựa trên truy vấn. Các điểm này là đề xuất bổ sung, không phải ràng buộc trích từ nguồn.
- Giới hạn số nhân vật thuộc một account và chính sách hệ phái được chơi phải kiểm trong giao dịch hoặc bằng cơ chế cạnh tranh tương đương. Duyệt giá trị mặc định và tham chiếu realm/map. Kiểm `realm_stage` với `realms.max_stage` phía server, vì điều kiện trải hai bảng. Xác nhận biểu diễn `BIGINT` và `NUMERIC` qua TypeScript/API để tránh mất chính xác do chuyển kiểu ngầm.
- `character_stats` lưu chỉ số cơ bản. Tập bảy bảng không có cột HP/MP hiện thời, thời gian cooldown hoặc trạng thái Dead. Chỉ lưu projection đã duyệt như tiến trình và vị trí lưu. Resume trong cùng tiến trình có thể lấy trạng thái runtime do server giữ theo chính sách grace. Cần duyệt cách rejoin sau restart, lưu vị trí an toàn, HP/MP và death/respawn. Không suy ra các hành vi này từ mặc định của bảng.
- Tạo phiên và hash refresh trước khi trả đăng nhập thành công. Dùng cập nhật có điều kiện/giao dịch cho rotate và logout để xử lý yêu cầu song song. Chốt mốc hết hạn và phạm vi phát hiện reuse nếu chỉ giữ một hash mỗi phiên. Tránh biến Redis thành nguồn duy nhất của trạng thái xác thực. Không có migration hoặc gói thư viện DB trong review này.

### `characters.version` và quyền ghi

Giữ `version INTEGER DEFAULT 0` như bảng nguồn. Đề xuất đưa version đọc chung với projection và chỉ update khi `id` và version kỳ vọng trùng, rồi tăng version nguyên tử và đọc giá trị mới từ bản ghi trả về. Ghi thuộc tính con cần nhất quán với projection phải cùng transaction. Không cập nhật được dòng nào là xung đột hoặc bản ghi không còn tồn tại, cần đọc lại và áp dụng chính sách retry/merge đã duyệt. Job lưu cũ không được ghi đè state mới. Cùng một tiến trình nên tuần tự hóa luồng lưu theo nhân vật và kiểm thế hệ controller trước khi nhận job, trước khi đăng ký owner mới khi save còn chờ và khi trả kết quả.

Version khóa quyền ghi trên bản ghi bền vững, còn một controller runtime là invariant riêng trong bộ quản lý phiên. Cần bài test hai writer cùng version, save/logout đua với rejoin, tác vụ cũ hoàn thành sau tác vụ mới, rollback stats và load sau restart. Chính sách conflict, checkpoint, retry sau mất DB và vòng đời xử lý delete cần chốt trước khi bật save thật.

## Thứ tự mở rộng 48 bảng còn lại

Các đợt dưới đây chỉ đặt thứ tự phụ thuộc cho những FR đã hoãn. Mỗi đợt cần chốt nghiệp vụ, kiểm ERD đối chiếu từ điển, tạo bảng cha trước bảng con, seed dữ liệu tham chiếu, kiểm migration sạch và upgrade từ schema trước, rồi mới bật đường ghi.

| Đợt sau Phase 3 | Bảng mới | Điều kiện trước khi mở |
| --- | --- | --- |
| Nền thế giới và danh mục | `spawn_points`, `enemy_definitions`, `enemy_spawns`, `currencies`, `character_wallets`, `item_definitions` | Maps và nhân vật đã có. Tạo mẫu địch trước enemy spawn, tiền tệ trước ví. Duyệt map, spawn, AI và loại tiền. |
| Túi đồ và trang bị | `item_stat_modifiers`, `inventory_items`, `equipment_slots`, `item_allowed_slots`, `character_equipment`, `enhancement_logs` | Mẫu vật phẩm có trước, tạo slot và inventory trước gán trang bị. Kiểm ownership, slot hợp lệ và ghi tăng cường hóa một lần. |
| Thắng PvE và phần thưởng | `loot_tables`, `loot_entries`, `reward_grants`, `reward_grant_items`, `reward_grant_currencies` | Mẫu địch, mẫu item, tiền và đường chuyển vào túi/ ví có trước. Chốt khóa idempotency cho event server theo BR48 vì bảng gốc chỉ ghi `event_id` NN. |
| Tu luyện, kinh mạch, kỹ năng | `realm_requirements`, `meridian_nodes`, `meridian_requirements`, `meridian_bonuses`, `character_meridians`, `skill_definitions`, `class_skills`, `character_skills`, `character_skill_slots` | Realm/class/character có trước. Tạo node/skill trước các bảng quan hệ. ERD gắn slot với kỹ năng nhân vật, cần duyệt cách ràng buộc sở hữu kỹ năng trong cặp character–skill. |
| Tổ đội, bang hội và liên lạc | `guilds`, `guild_members`, `guild_applications`, `guild_wallets`, `parties`, `party_members`, `party_invitations`, `chat_channels`, `chat_messages` | Tạo cả party và guild trước chat channel vì có hai FK tùy chọn. Kiểm quyền thành viên, lời mời, kênh chat và ví. |
| Raid và PvP mùa giải | `boss_raids`, `raid_participants`, `pvp_seasons`, `pvp_matches`, `match_participants`, `pvp_ratings` | Map, nhân vật và mẫu địch có trước. Chốt xếp trận, mùa giải, góp công và cách tính kết quả. |
| Chợ | `market_listings`, `market_transactions`, `market_price_history` | Inventory, mẫu vật phẩm, tiền và ví có trước. Cột `market_listings.item_definition_id` ghi FK+IDX trong bảng dù được lược trong sơ đồ chợ. Kiểm giữ vật phẩm, khấu trừ, khóa cạnh tranh và request lặp. |
| Công thành | `territories`, `siege_events`, `siege_participants`, `siege_player_results` | Guild, thành viên và character có trước. Tạo territory rồi siege event rồi người tham gia/kết quả. Đối chiếu liên kết event–guild của kết quả với khóa ghép participant trước khi chốt DDL. |

Tổng cộng 7 bảng Phase 3 và 48 bảng hoãn, bảo toàn 55 bảng nguồn. Trước mỗi đợt, đối chiếu số lượng và kiểu, nullability, FK, quyền ghi, không mất dữ liệu và rollback với PostgreSQL thực.

## Phase 4.2 + Phase 5.2

Migration 008 bổ sung `character_quests` cho lát cắt nhiệm vụ. Khóa `(character_id, quest_id)` bảo đảm mỗi nhân vật nhận một lần. Mảng JSONB giữ số lượng theo thứ tự mục tiêu. Thời điểm nhận và hoàn thành thuộc PostgreSQL. UUID hoàn thành được giữ từ lúc nhận và dùng trong sổ `character_experience_rewards`. Quest và NPC là catalog TypeScript dùng chung cho lát cắt, phần từ điển DDL học thuật giữ nguyên.

Giao dịch cấp EXP quái cập nhật mục tiêu qua chính khóa UUID đời quái của ledger. Giao dịch trả nhiệm vụ ghi level/EXP, ledger và dấu hoàn thành dưới khóa dòng nhân vật. Tập cột vị trí tiếp tục dùng CAS version riêng. `ggd_dev` vẫn ở 006. Áp dụng 007 rồi 008 theo CLI migration sau khi có danh tính migration hợp lệ. [Giao dịch và quyền cần thiết](QUEST_WORLD_INTERACTION.md)

## Accelerated Package 03

Migration 009 bổ sung lát cắt `item_definitions`, `inventory_items`, `character_wallets`, `character_loot_drops` và `character_inventory_operations`. Catalog runtime giữ mô tả, đan, cấp/hệ phái và modifier. Catalog PostgreSQL giữ code, giới hạn stack và ô trang bị để ràng buộc bản ghi sở hữu. Lát cắt dùng đúng một vị trí túi hoặc ô trang bị trên mỗi dòng. Ví có một cột BIGINT Linh Thạch trong pha một loại tiền. Schema học thuật đầy đủ và các bảng catalog mở rộng giữ trong roadmap.

Loot ghi dưới khóa nhân vật cùng ledger EXP quái và tiến độ mục tiêu. Nhặt đối chiếu chủ, map, expiry, vị trí server, sức chứa và biên nhận. CAS vị trí giữ cột version hiện tại. Fixture nâng cấp từ 008 kiểm khóa ngoại, rollback, COMMIT chưa rõ và cập nhật đồng thời. `ggd_dev` ở 006 sẽ cần 007–009 sau khi có danh tính migration và đợt nâng cấp được duyệt. [Chi tiết giao dịch](LOOT_INVENTORY_EQUIPMENT.md)

## Accelerated Package 03B

Mua cửa hàng NPC dùng cùng khóa dòng của nhân vật và cùng biên nhận `character_inventory_operations` từ 009. Fingerprint mua lưu shop, item, số lượng và tổng tiền đã trừ. Ví BIGINT, vật phẩm và biên nhận nằm trong cùng giao dịch. Kiểm upgrade hiện hành giữ nguyên checksum và tiếp tục dùng fixture cô lập. Migration mới cho cửa hàng chưa cần thiết. [Giao dịch, lưu giữ và kiểm chứng](NPC_SHOP_ECONOMY.md)

## Accelerated Package 04

Tu luyện dùng catalog `realms`, `characters.realm_id`, `realm_stage`, sổ nhiệm vụ 008 và ví/túi/biên nhận 009. Khóa dòng nhân vật tuần tự hóa mọi thay đổi tài nguyên. CAS vị trí ghi riêng phiên bản và tọa độ. Các mốc kinh mạch được chiếu từ cảnh giới, giữ bảng học thuật cho cấp nút và phân bổ tài nguyên trong roadmap. [Transaction và kiểm chứng](CULTIVATION_REALM_PROGRESSION.md)

## Accelerated Package 05

Migration 010 thêm Thanh Linh Trượng và Huyền Trận Bàn vào `item_definitions`. Profile tạo nhân vật dùng mã của `character_classes` và các hàng `character_stats` hiện có. Nhân vật Kiếm Tu đã có giữ giá trị đã lưu. Hành trang chọn vũ khí theo class trong giao dịch dưới cùng khóa và UUID. Hiệu ứng, cooldown và chỉ số hiệu dụng là dữ liệu mô phỏng. [Thiết kế và kiểm chứng](CHARACTER_CLASSES_COMBAT.md)

## Accelerated Package 06

Migration append-only 011 bổ sung Thiên Cơ Thành và Huyền Cơ Di Tích cho `maps`, cùng ràng buộc chiều rộng và chiều cao theo map của `character_loot_drops`. Q005–Q007 dùng `character_quests` và UUID hoàn thành như trước. Enemy và portal nằm trong catalog TypeScript, còn XP, nguồn loot và nhận loot dùng ledger, FK và biên nhận hiện hành. Không thay đổi map nhân vật khi dùng portal. Fixture nâng cấp xác nhận migration và replay trên cùng đời boss.

[Quy tắc map và reward](WORLD_EXPANSION_BOSS_SYSTEM.md)
