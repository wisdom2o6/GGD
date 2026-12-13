# Nền RPG và thế giới Bích Lâm

## Chơi thử

```powershell
node --env-file=.env.local scripts/play-rpg-fixture.mjs
```

Mở `http://127.0.0.1:5174`, đăng ký tài khoản fixture, tạo Kiếm Tu, chọn nhân vật và bấm **Vào Bích Lâm**. Đi sang phải từ Trạm dẫn đường để gặp Linh Thú đầu tiên. WASD để đi, Shift để lướt, Space để nhảy, chuột trái để chém, E hoặc chuột phải để đỡ đòn, phím 2 để dùng Tam Kiếm Trận. Escape mở trình đơn về danh sách. **Vào thế giới** trên danh sách là lối vào Đấu trường cho nhân vật Đấu trường.

Launcher dùng `TEST_DATABASE_URL` và một schema ngẫu nhiên mới. Schema được dọn khi thoát có kiểm soát bằng Ctrl+C. Hai tham số tùy chọn là cổng trình duyệt và cổng backend. Với PostgreSQL persistent, `npm.cmd run db:migrate:status` kiểm tra 007. Sau khi đã cấu hình danh tính migration hợp lệ cho cùng DB, `npm.cmd run db:migrate` áp dụng migration rồi `npm.cmd run dev` mở luồng thường. Cấu hình hiện tại thiếu `MIGRATION_DATABASE_URL`, nên `ggd_dev` còn ở 006 và server xác thực tiếp tục thực thi cổng migration hiện có.

## Bản đồ, điều khiển và vòng đời

Bích Lâm là một GameWorld PvE 2.400 × 2.400, dùng chung định nghĩa địa hình giữa Canvas và máy chủ. Mặt đất đi được ngoài các hình chữ nhật rừng, nước và đá. Camera bám người chơi, kẹp biên theo viewport và đổi con trỏ về tọa độ thế giới. Renderer vẽ phần địa hình nhìn thấy cùng nhân vật, phi kiếm và các hiệu ứng Z. Player/quái quét lần lượt X và Y với bán kính thực thể. Dash giữ hướng và dừng theo trục gặp vật cản, trượt theo trục còn lại. Vật cản chặn melee, đường ngắm quái và phi kiếm theo mặt bằng. Nhảy dùng Z cho va chạm chiến đấu và vẫn chịu địa hình theo XY.

Trạm dẫn đường có dải spawn an toàn. Khách đi từ Đấu trường vào Bích Lâm ở trạm, giữ map và checkpoint Đấu trường. Vị trí tham quan tồn tại trong runtime và qua resume cùng thực thể. Với bản ghi đã có map Bích Lâm, hệ thống kiểm vị trí bằng hình học rồi dùng autosave/finalization CAS hiện hành. Nếu vị trí lưu nằm ngoài biên hoặc trong vật cản, dùng spawn an toàn. Lát cắt chưa có UI đổi map lưu bền vững.

Bốn Linh Thú dùng một định nghĩa tạm thời. Mỗi con có 48 HP, công 12, thủ 2, tốc độ 105, tầm phát hiện 240, bán kính đòn 42 cộng bán kính player, lãnh địa 360, hồi đòn 1,4 giây, hồi sinh sau 15 giây. ID runtime giữ nguyên qua hồi sinh và UUID thế hệ đổi. Quái đứng yên, đuổi, đánh, quay về, gục và hồi sinh. AI dùng tầm nhìn và chỉ đuổi trong lãnh địa, tự đặt về spawn nếu kẹt khi quay về. Đòn quái dùng né Dash, parry và kiểm cao độ. Đòn kết liễu hợp lệ từ controller hiện hành nhận 45 EXP. Đòn vào quái đã gục, Dummy và tác động còn lại của controller cũ ở Bích Lâm không cấp thưởng.

## Chỉ số và giá trị phát triển

Admission xác thực tải level/EXP, cảnh giới/tầng, HP/MP gốc, công/thủ gốc, tỷ lệ/hệ số chí mạng và tốc độ. Thuộc tính gốc giữ riêng khỏi thuộc tính hiệu dụng. `effectiveStats` nhận modifier cộng cho lần mở rộng sau. Tăng trưởng mỗi cấp là +6 HP tối đa, +4 MP tối đa, +2 công và +1 thủ. Tốc độ hiệu dụng bị giới hạn ở 900. HP/MP hiện tại đầy ở lượt vào mới hoặc hồi sinh và giữ theo runtime khi resume. Lên cấp tăng trần và giữ lượng đang có trong giới hạn mới.

Tam Kiếm Trận ở Bích Lâm cần 24 MP, hồi 8 MP/giây trong giới hạn. Kiểm MP khi bắt đầu cast, chỉ trừ một lần khi server chấp nhận phát phi kiếm. Cast bị ngắt hoặc vượt trần phi kiếm trước khi phát không trừ MP. Cooldown, buffer, sequence và action ID giữ luật hiện hành. Đấu trường giữ luật sát thương và phát phi kiếm cũ. Offline giữ điều khiển và hành vi cũ.

Trong Bích Lâm, đòn player lấy damage frame hiện có, cộng chênh lệch giữa công hiệu dụng và công Kiếm Tu cấp 1 (10), kẹp tối thiểu 1, nhân hệ số nếu server roll chí mạng, trừ thủ quái, làm tròn và kẹp tối thiểu 1. Quái gây tối thiểu 1 damage sau khi trừ thủ hiệu dụng người chơi. Mỗi cấp cần `40 + 20 × (level − 1)` EXP. EXP dư chuyển sang cấp sau, mức tăng trưởng dừng ở cấp 100. Phép tính dùng BigInt và EXP lưu trong phạm vi BIGINT PostgreSQL. Hồ sơ Kiếm Tu level 1 và danh sách hệ phái có quyền tạo giữ nguyên.

## Ghi EXP và mạng

Migration 007 thêm map `JADE_FOREST` và sổ `character_experience_rewards` với `event_id` là UUID duy nhất của một đời quái. Giao dịch khóa dòng nhân vật theo ID/chủ/map rồi kiểm projection level/EXP kỳ vọng, chèn sổ và cập nhật level/EXP. Runtime chỉ công bố projection và thông báo sau khi DB xác nhận. Nếu chưa rõ COMMIT, thử lại cùng UUID. Hàng đợi tối đa 64 chủ, mỗi chủ tối đa 4 phần thưởng, 2 công việc đồng thời và tối đa 4 lần thử. Khi vượt giới hạn hoặc hết retry, ghi chẩn đoán và chỉ hiển thị phần thưởng đã xác nhận. Phần thưởng đang đợi trước COMMIT vẫn phụ thuộc vòng đời tiến trình.

Vị trí và EXP ghi hai tập cột riêng dưới cùng row lock PostgreSQL. `characters.version` tiếp tục fence write owner của vị trí. EXP dùng level/EXP kỳ vọng riêng và UUID sổ làm dấu xác nhận. Autosave không ghi EXP, EXP không thay điểm lưu hay version vị trí. Admission chờ nếu lượt ghi EXP trước còn xử lý. Chỉ số hiệu dụng được tính lại từ level đã commit và base stats đã tải. Quyền thêm cho role hạn chế cần được DBA cập nhật khi làm thủ tục riêng gồm SELECT/INSERT sổ và UPDATE level/experience. Phase này không thay đổi quyền persistent.

Snapshot 20 Hz gửi HP/MP/cấp và trạng thái quái. Control frame gửi thông tin chi tiết sau ACK hoặc khi EXP đã commit. Ngưỡng và EXP dùng chuỗi thập phân. Controller hiện hành và ghi vị trí giữ cổng AUTH/JOIN/ACK/lease. [Định dạng wire](../NETWORK_PROTOCOL.md)

## Kiểm chứng và phần còn lại

- `npm.cmd run typecheck` và `npm.cmd run build` đạt. `npm.cmd test` đạt 187/187, gồm công thức sát thương Bích Lâm, MP, va chạm quét, đổi hệ tọa độ camera, vòng đời quái và codec.
- `npm.cmd run test:db` đạt 57/57 trên PostgreSQL 18.6 với schema fixture, gồm nâng cấp từ 006, dữ liệu Kiếm Tu có sẵn, EXP và autosave đồng thời, rollback khi ghi tiến trình lỗi và phát lại sau COMMIT chưa xác nhận.
- Chrome 158 headless thật trên Windows với Vite/Canvas/PostgreSQL fixture. Lát cắt đăng nhập, chọn Kiếm Tu có sẵn, vào bản đồ, di chuyển, đổi viewport, nhắm phi kiếm sau khi camera dịch chuyển, chém hạ quái, nhận +45 EXP (cấp 2, 5/60), mất kết nối và resume cùng thực thể, Escape về danh sách rồi vào mới. DB xác nhận một dòng thưởng và nguyên checkpoint Đấu trường.
- 8 client loopback (5 Bích Lâm, 3 Đấu trường) thu 2.413 snapshot, p95 khoảng cách nhận 62,79 ms và 2 checkpoint Bích Lâm. 64 client Bích Lâm thu 19.264 snapshot, p95 62,29 ms và 32 checkpoint. Cả hai lượt gồm client legacy/compact, khoảng 15 giây tải sau admission, một reward, một resume và 0 đóng socket ngoài dự kiến. Đây là hồi quy local, chưa có bằng chứng WAN hay tải dài hạn.
- Lệnh tái kiểm chứng dùng `node --env-file=.env.local scripts/benchmark/rpg-world-browser.mjs` và `node --env-file=.env.local scripts/benchmark/rpg-world-multiplayer.mjs 8` hoặc tham số `64`.
- Chưa có loot/túi đồ, minimap, pathfinding, điều chỉnh cân bằng qua chơi người thật, hay xác minh production và accessibility mở rộng. Phase 3 còn **CONDITIONALLY ACCEPTED**. [Các hạng mục hoãn](../ROADMAP.md)
