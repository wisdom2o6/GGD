# Ma trận truy vết Phase 3.0

ID giữ nguyên từ Chương 2. [Danh mục nguồn](ACADEMIC_SOURCE_REFERENCE.md) có đủ 79 FR và 60 BR. Ma trận dưới đây rà soát từng ID ưu tiên và các sai khác tác động đến kiến trúc hoặc hành vi Phase 2. Cột kiểm thử mô tả bằng chứng cần có khi triển khai. Các pha trong bảng là thứ tự đề xuất, chưa cấp phép triển khai.

**Cập nhật Phase 3.1.** Cột hiện trạng phía dưới ghi baseline game. [Nền PostgreSQL](POSTGRESQL_FOUNDATION.md) bổ sung bằng chứng tầng dữ liệu cho FR01–FR04 và BR01/BR07–BR10, gồm tạo dữ liệu account/session, kiểm unique, FK, stats trong giao dịch và đọc theo account. FR06–FR10 có projection, seed và CAS nội bộ dùng ở pha sau. Các biên auth, HTTP/WS, UI, chỉ số sản phẩm và nối lưu trữ vào gameplay tiếp tục theo cột khoảng cách.

## Tài khoản, nhân vật và kết nối

| ID | Thiết kế học thuật | Hiện trạng | Trạng thái | Khoảng cách | Pha đích | Kiểm thử cần có | Quyết định cần duyệt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FR01 | Đăng ký username/email/password | Chưa có HTTP auth/account | Thiếu | UC01, validate, hash và lưu | 3.1 Auth | Dữ liệu hợp lệ/sai, trùng và lỗi DB | Chuẩn tên, email, mật khẩu |
| FR02 | Login bằng tài khoản đã đăng ký, UC02 dùng username hoặc email | Chưa có login | Thiếu | HTTP lookup và verify hash | 3.1 Auth | Hai cách login, sai credentials | Chuẩn hóa và phân biệt username dạng email |
| FR03 | Xác thực và cấp phiên truy cập | WS join tạo phiên gameplay tạm | Thiếu | Auth session bền vững và token | 3.1 Auth | Token hợp lệ, hết hạn, thu hồi, refresh song song | TTL và chính sách token |
| FR04 | Logout và kết thúc phiên hiện tại | Close socket giải phóng phiên runtime | Thiếu | Thu hồi auth session và xử lý socket gắn phiên | 3.1 Auth, tích hợp WS sau | Logout lặp, session khác vẫn hoạt động, socket cũ mất quyền | Mốc thu hồi socket |
| FR05 | Chặn chức năng khi chưa xác thực hoặc phiên sai | Chỉ chặn input trước join | Một phần | Gác quyền ở API và online join | 3.1 Auth → Phase 3 WS | Thiếu token, sai phiên, legacy/compact không bypass | Chuyển đổi client cũ |
| FR06 | Tạo nhân vật theo tên và hệ phái | Spawn Player tạm, chưa có roster | Thiếu | UC04, danh mục, quota, tạo nhân vật và stats nguyên tử | Phase 3 nhân vật | Trùng tên đồng thời, chưa hỗ trợ hệ phái, rollback | Quota, hệ phái mở, bộ chỉ số |
| FR07 | Xem và chọn nhân vật thuộc tài khoản | Join không nhận định danh nhân vật | Thiếu | API theo account và kiểm lại khi join | Phase 3 nhân vật/WS | Không thấy/không chọn nhân vật khác chủ | Cách chọn và phiên nhiều tab |
| FR08 | Quản lý HP, MP, tấn công, level, cảnh giới | HP và damage runtime, chưa có MP/progression | Một phần | Lưu stats cơ bản và realm; cân bằng MP, growth sau | Phase 3 dữ liệu → gameplay | Stats cùng transaction, nạp đúng class/realm, HP/MP trong biên khi mở | Bộ chỉ số và công thức |
| FR09 | Vị trí, hướng và trạng thái trong thế giới | GameWorld authoritative, spawn theo slot | Một phần | Binding nhân vật bền vững và vị trí lưu | Phase 3 WS/lưu | Snapshot đúng nhân vật và source spawn hợp lệ | Vị trí được lưu và fallback |
| FR10 | Lưu và khôi phục tiến trình | Dữ liệu world trong RAM | Thiếu | Projection bền vững, version và rejoin | Phase 3 lưu | Save/load qua restart, xung đột version | Checkpoint và phạm vi persistence |
| FR11 | WebSocket gameplay sau xác thực | WS v1 có join không auth; subprotocol chọn codec | Một phần | AUTH/JOIN, gác trước spawn/input | Phase 3 WS | Thiếu/hết hạn token, sau AUTH mới join, cả hai codec | Version/negotiation và transition |
| FR12 | Ánh xạ mỗi kết nối với nhân vật | Socket ánh xạ Player UUID runtime | Một phần | Binding account/session/character/controller | Phase 3 WS | Hai socket cùng character, callback cũ | Từ chối hay takeover có điều kiện |
| FR17 | Nối lại và đồng bộ trạng thái hiện tại | Client backoff, join UUID mới, nhận snapshot | Một phần | UC06 resume/rejoin cùng character sau xác thực | Phase 3 WS/resume | Rớt mạng, auth lại, snapshot hiện tại, không duplicate entity | Grace và fallback sau restart |
| BR01 | Username/email duy nhất | Chưa có account | Thiếu | Unique enforcement ở PostgreSQL | 3.1 Auth | Hai request đồng thời trùng riêng từng trường | Chuẩn hóa và collation |
| BR02 | Trường bắt buộc và hợp định dạng | Parser gameplay riêng | Thiếu | Schema đăng ký/xác thực | 3.1 Auth | Trống, quá dài, Unicode, sai email | Quy tắc định dạng |
| BR03 | Băm an toàn, UC01 nêu Argon2id | Chưa lưu mật khẩu | Thiếu | Hash/verify phía server | 3.1 Auth | DB chứa hash, verify sai/đúng | Tham số và ngân sách hashing |
| BR04 | Access token có chữ ký và thời hạn | Chưa có JWT | Thiếu | JWT có hạn và validate claims | 3.1 Auth | Sai chữ ký/issuer/audience/expiry | TTL và vòng đời khóa |
| BR05 | Chức năng bảo vệ chỉ dùng phiên còn hiệu lực | Input yêu cầu join thường | Thiếu | Kiểm phiên ở biên HTTP/WS và thu hồi quyền runtime | 3.1 Auth → Phase 3 WS | Phiên revoked/hết hạn bị từ chối | Mốc kiểm lại socket |
| BR06 | Giới hạn tần suất login | Giới hạn tin WS gameplay | Thiếu | Rate limit login riêng | 3.1 Auth | 429 và phục hồi đúng | Khóa limit, cửa sổ, giới hạn |
| BR07 | Nhân vật có tài khoản hợp lệ | Player tạm không account | Thiếu | FK bắt buộc và kiểm account | Phase 3 nhân vật | Không tạo orphan | Vòng đời khi account đóng |
| BR08 | Tên nhân vật duy nhất toàn hệ thống | UUID tạm, chưa có tên bền vững | Thiếu | UK và chuẩn hóa tên | Phase 3 nhân vật | Tạo trùng đồng thời, biến thể tên | Hoa/thường và Unicode |
| BR09 | Server khởi tạo stats theo hệ phái | Spawn dùng Player chung | Chờ quyết định | Khởi tạo stats từ cấu hình đã duyệt | Phase 3 nhân vật | Class hợp lệ, client gửi stats giả bị chặn | HP/MP/attack/defense/speed/crit, class khả dụng |
| BR10 | Không truy cập hoặc điều khiển nhân vật khác chủ | Input gắn socket, chưa có tài khoản | Một phần | Kiểm ownership ở API/join/resume | Phase 3 nhân vật/WS | Cross-account list/join/resume | Chính sách nhiều phiên |
| BR11 | Chỉ phiên đã xác thực mới vào world | Join v1 chưa AUTH | Thiếu | Gate AUTH + join + bind | Phase 3 WS | Cả hai codec không spawn trước auth | Chuyển giao hợp đồng |
| BR12 | Một controller hợp lệ tại một thời điểm | Một Player tạm trên socket | Thiếu | Claim theo character, thế hệ binding | Phase 3 WS | Join đồng thời và close callback đến muộn | Từ chối hoặc takeover |
| BR13 | Vị trí/trạng thái ban đầu do server | Spawn theo slot tại server | Một phần | Nạp projection và chọn spawn hợp lệ | Phase 3 WS | Tọa độ giả, map hết hoạt động | Spawn map/điểm lưu và fallback |
| BR14 | Input sau join và đồng bộ ban đầu | Server kiểm join; browser có thể gửi sau welcome | Một phần | Chốt hàng rào first full snapshot | Phase 3 WS | Input trước AUTH/join/initial sync | Cơ chế mở cổng input |
| BR55 | Phát hiện kết nối không hoạt động | Heartbeat, timeout, dọn socket | Đạt Phase 2 | Kiểm lại tương tác với auth/grace | Hồi quy Phase 3 WS | Socket câm, deadline, close khi load | Chu kỳ/timeout nếu cần đổi |
| BR56 | Resume phải xác thực và kiểm chủ | Backoff và join thường | Thiếu | Re-auth, owner check trên resume | Phase 3 resume | Token hết hạn, account sai | Chính sách grace và re-auth |
| BR57 | Không replay input chiến đấu hết hạn | Close/reset queue và kiểm sequence | Đạt trên phiên tạm | Cảnh giới thế hệ socket cho nhân vật bền vững | Hồi quy Phase 3 resume | Mất mạng khi spam action, seq cũ bị loại | Cách reset seq/epoch |
| BR58 | Mất kết nối không cho miễn nhiễm hay đổi kết quả | Despawn ngay khi release socket, có thể mất mục tiêu trong combat | Chờ quyết định | Giữ state/hitability an toàn trong grace hoặc chính sách tương đương | Phase 3 resume | Rớt mạng trước hit/defeat, rejoin không xóa hậu quả | Grace, HP/death và PvE/PvP policy |
| BR59 | Khôi phục từ trạng thái server hiện tại | Snapshot world hiện tại sau join, Player mới | Một phần | Resume entity đúng và full snapshot, bỏ buffer cũ | Phase 3 resume | Mất kết nối qua một lần bị hit/defeat | State còn giữ và fallback restart |
| BR60 | Không sinh nhiều entity/controller cho cùng nhân vật khi nối lại | Mỗi reconnect sinh Player runtime mới | Thiếu | Claim/bind nguyên tử, cleanup theo thế hệ | Phase 3 resume | Nối lại song song, callback cũ không xoá owner mới | Takeover và hiệu lực ownership |

## Chênh lệch gameplay và mạng cần rà soát

| ID | Thiết kế học thuật | Hiện trạng | Trạng thái | Khoảng cách | Pha đích | Kiểm thử cần có | Quyết định cần duyệt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FR45, BR18 | Bản đồ mở 2400 × 2400 và biên/vật cản | `WORLD_SIZE` 1280 × 720, arena và clamp | Khác | World/map, collision và camera | Mở rộng thế giới | Góc/biên, tọa độ aim và spawn, tải | Khi nào chuyển map sản phẩm |
| FR36, BR28, BR29, BR33 | Parry authoritative 180 ms chặn đòn đủ điều kiện | `PARRY_CONFIG` 180 ms, server quyết kết quả | Đạt Phase 2 theo phạm vi combat | Giữ điều kiện melee, projectile và timing | Hồi quy Phase 3 | Biên active, hit/projectile và PvE/PvP | Giữ Phase 2 |
| BR32 | Recovery thất bại 320 ms | `combat.ts` 280 ms | Khác | Giá trị cân bằng | Sau Phase 3 | Thất bại và biên chuyển trạng thái | Duyệt cân bằng trước khi đổi |
| FR37, BR30 | Parry gây stagger 1,3 giây khi không miễn nhiễm | 0,85 giây từ cấu hình và nhánh PvP/Dummy; hit thường có timer riêng | Khác | Thời lượng và đối tượng | Sau Phase 3 | Đo thật theo tick và chain stagger | Duyệt cân bằng |
| BR31 | Stagger tăng sát thương hợp lệ 50% | Dummy nhận 1,5× ở melee/đòn lao offline/phi kiếm, đường damage trực tiếp lên Player không dùng hệ số chung | Một phần | Phạm vi áp dụng theo mục tiêu/skill/mode | Sau Phase 3 | Tách Player và Dummy, melee và projectile | Chốt phạm vi bonus |
| FR23, BR19 | Prediction local và reconciliation/replay theo ack | `lastProcessedSeq` và snapshot buffer, chưa prediction gameplay hoặc rewind/replay | Một phần | State dự đoán và correction | Nâng cấp mạng sau Phase 3 | Lệch vị trí, packet reorder/loss, reset khi reconnect | Phạm vi dự đoán và correction |
| FR24 | Nội suy thực thể từ xa | `NetworkClient` có lịch sử snapshot và delay mặc định 100 ms ở 20 Hz | Đạt Phase 2 | Giữ đường UI và codec | Hồi quy Phase 3 | Interpolation với jitter và reset | Giữ baseline |
| UC10, BR33, Chương 1 | Lag compensation theo trạng thái lịch sử trong giới hạn server | Kết quả theo tick server khi xử lý input, không rewind hitbox | Hoãn | Lịch sử tick và chính sách công bằng | Nâng cấp mạng sau Phase 3 | Parry/hit với độ trễ lệch và trần rewind | Min/max, fairness và anti-abuse |
| FR40, BR34–BR39 | Launcher, phi thân, combo Z do server mô phỏng | Offline có `LAUNCHER`/phi thân, online có jump và aerial combo nhưng action schema thiếu launcher | Một phần | Đồng bộ Launcher và pursuit | Gameplay sau Phase 3 | Hit XY/Z, điều kiện pursuit và landing | Phạm vi và cân bằng |
| FR41, BR40–BR44 | Lướt Xuyên Kiếm và Tam Kiếm Trận có cấu hình server | `SKILL_1` offline, `SKILL_2` online với cooldown và dedup | Một phần | Skill 1 qua protocol, không chỉ là Dash | Gameplay sau Phase 3 | Skill1 hit/cooldown/duplicate theo mode | Duyệt gameplay theo hệ phái |
| FR08, FR21, FR42, FR55, BR42 | Linh lực, tiêu hao, giới hạn, sync và HUD | Runtime/canonical snapshot hiện thiếu MP; đã có cooldown và HP | Thiếu MP | Schema có `base_mp`, còn cost/regen/current MP và wire | Phase 3 danh mục → gameplay | MP không âm/vượt max, thiếu MP từ chối cast | Initial MP, regen, cost, lưu/đồng bộ |
| FR44, BR51–BR54, UC13 | Dead, chờ và gửi yêu cầu respawn; server xác minh | Online tự hồi sinh sau 0,6 giây ở vị trí server cùng ID runtime. Offline Player có nhánh reset HP riêng | Khác | Flow yêu cầu, UI và chính sách spawn cho character | Gameplay sau Phase 3, phối hợp resume | Không nhận input chết, timer, request lặp, đang hồi sinh khi reconnect | Auto hay yêu cầu, điểm hồi sinh, HP/MP sau hồi sinh |
| FR25, FR32, BR15, BR17, BR20, BR27 | Server authoritative, fixed-step 60 TPS | Node simulation 60 Hz, snapshot 20 Hz, client gửi input | Đạt Phase 2 | Cách ly I/O khi thêm auth/save | Hồi quy Phase 3 | Chạy 110 test và tải, auth/DB chậm không chặn tick | Giữ baseline |

## Các nhóm yêu cầu còn lại

| ID | Thiết kế học thuật | Hiện trạng | Trạng thái | Khoảng cách | Pha đích | Kiểm thử cần có | Quyết định cần duyệt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FR13–FR16 | Input, snapshot/event, thứ tự/rate limit và dọn kết nối | Tin v1 có parser, sequence, token bucket và cleanup | Đạt Phase 2 | Kiểm hồi quy qua auth/binding | Phase 3 WS | Invalid/stale/rate limit, pending, cũ disconnect | Giữ giới hạn baseline |
| FR18–FR20, FR22 | Thông tin kết nối/RTT, nhiều người, đồng bộ chuyển động và sự kiện | Có trạng thái kết nối, RTT trong harness, nhiều socket, vị trí/Z/hướng và các event chọn lọc. Snapshot chưa truyền đủ vận tốc hay mọi event học thuật | Một phần | HUD độ trễ, wire velocity/event nếu cần | Nâng cấp mạng/UI | RTT/hiển thị, backpressure, codec, spawn/despawn | Trường wire và event ưu tiên |
| FR26–FR31, BR16 | WASD/aim, vật lý/Z/Dash, giới hạn và collision | Di chuyển, aim, normalize, jump/dash, clamp arena, hitbox. Người chơi có thể đi xuyên nhau | Một phần | Vật cản và collision thế giới | Mở rộng thế giới | Diagonal, Z, i-frame, biên/vật cản | Collision geometry và chính sách đi xuyên |
| FR33–FR35, FR38–FR39, FR43, BR21–BR26 | Combo ba nhịp, frame data, hit, cancel, buffer, damage | Ground/aerial combo, startup/active/recovery, hitbox, các cancel và buffer hiện hành | Đạt Phase 2 theo luật hiện hành | Giữ luật và 150 ms buffer | Hồi quy Phase 3 | Thứ tự, trùng input, nhiều hit, cancel và damage | Giữ baseline, duyệt thay đổi balance riêng |
| FR46–FR49, BR45–BR47, BR50 | Enemy/spawn/AI authoritative, dừng đánh khi chết và respawn | Dummy tại server, phản đòn và tự reset, chưa có spawn catalog/AI open-world đầy đủ | Một phần | Enemy definitions/spawns và truy đuổi/quay về | Thế giới và AI | Target, aggro, cooldown, chết và respawn | AI, vị trí và chu kỳ |
| FR50, BR48–BR49 | Thưởng/EXP authoritative một lần cho sự kiện hợp lệ | Có hit/defeat runtime, chưa cấp thưởng bền vững | Hoãn | Event key, grant và update inventory/wallet | Phần thưởng | Sự kiện trùng, rollback, chống cấp hai lần | Điều kiện, pool và khóa idempotency |
| FR51–FR54, FR56–FR57 | Canvas, camera/minimap, biểu diễn Z, hiệu ứng cảnh báo và phản hồi | Canvas, hiển thị Z, telegraph, hiệu ứng hiện hành; arena cố định khác camera bám của world | Một phần | Camera, minimap và hoàn thiện hiệu ứng | Thế giới/UI | Viewport, camera biên, minimap, hiệu ứng không chặn tick | UX theo map và mode |
| FR58–FR62 | EXP/level, ba realm, kinh mạch, đột phá và tăng stats | Chưa có progression bền vững | Thiếu/hoãn | Seed realm ở Phase 3, cơ chế tăng trưởng sau | Phase 3 danh mục → tu luyện | 9 tầng, điều kiện và atomic breakthrough | Công thức, tài nguyên, xác suất |
| FR63–FR67 | Inventory, sử dụng/equip, tính lại stats, cường hóa | Chưa có inventory bền vững | Hoãn | Bảng vật phẩm, giao dịch equip/enhance | Túi đồ và trang bị | Owner, slot, rollback, cập nhật stats đúng | Quy tắc item/slot/cường hóa |
| FR68–FR71 | Chat, mời/tham gia/rời nhóm và phối hợp | Có nhiều người trong arena, chưa có party/channel | Hoãn | Membership, ACL, chat và hỗ trợ đồng đội | Tổ đội và liên lạc | Quyền kênh, lời mời hết hạn, không trùng membership | Vai trò và nhóm/kênh |
| FR72–FR75 | Raid nhiều giai đoạn, 1v1/3v3, mùa giải và cân bằng | Có PvP thử nghiệm, chưa có raid, matchmaking hoặc rating | Hoãn | Raid/season/match/rating và công bằng | Raid và PvP xếp hạng | Contribution, team, result/rating một lần | Match rules, balance và season |
| FR76–FR77 | Chợ và lịch sử/toàn vẹn giao dịch | Chưa có chợ | Hoãn | Escrow, lịch sử giá, transaction mua bán | Chợ | Đồng thời, retry, ví/item nhất quán | Thuế, giá và idempotency |
| FR78–FR79 | Bang hội và công thành | Chưa có | Hoãn | Thành viên, lãnh thổ, siege | Bang hội/công thành | Quyền hội, một kết quả, cập nhật lãnh thổ | Quy tắc hội và siege |

Dùng [lộ trình DB](DATABASE_IMPLEMENTATION_ROADMAP.md) khi mở các nhóm hoãn. BR58 cần chính sách riêng cho kết nối lại trong chiến đấu để kết quả server vẫn có hiệu lực khi socket đã mất.
