# Nhiệm vụ và tương tác ở Bích Lâm

## Chơi thử

```powershell
node --env-file=.env.local scripts/play-rpg-fixture.mjs
```

Mở `http://127.0.0.1:5174`, đăng nhập hoặc tạo Kiếm Tu rồi chọn **Vào Bích Lâm**. Đi lên phía bắc của Trạm dẫn đường để gặp Mộc Linh. **F** tương tác với mục tiêu gần nhất, **J** mở nhật ký, **Escape** đóng hộp thoại hoặc mở trình đơn khi đang chơi. Bản đồ nhỏ chỉ vị trí người chơi, NPC và mục tiêu hiện hành. Launcher áp dụng tất cả migration vào schema mới từ `TEST_DATABASE_URL`. Thoát có kiểm soát bằng Ctrl+C sẽ dọn cả dữ liệu chơi thử trong schema đó.

| Nhiệm vụ | Điều kiện và mục tiêu | Thưởng |
| --- | --- | ---: |
| Q001 · Bước chân tu luyện | Nhận từ Mộc Linh, kích hoạt Trạm dẫn đường rồi trả Mộc Linh | 20 EXP |
| Q002 · Linh Thú náo loạn | Hoàn thành Q001, nhận Q002, kết liễu ba Linh Thú hợp lệ ở Bích Lâm, rồi trả Mộc Linh | 80 EXP |
| Q003 · Cảm ứng linh lực | Hoàn thành Q002, nhận Q003, tương tác với Linh Đài phía đông rồi trả Mộc Linh | 120 EXP |

Tên, số lượng và mức thưởng là giá trị phát triển tạm thời. Mỗi đời Linh Thú vẫn có 45 EXP. Kích hoạt trạm ghi một mục tiêu được lưu theo nhân vật. Điểm lưu Đấu trường, respawn và chế độ khách tham quan tiếp tục dùng quy tắc Phase 5.1A.

## Tương tác và giao thức

Catalog dùng chung ghi ID, bản đồ, vị trí, bán kính, loại, thoại và danh sách nhiệm vụ. Mộc Linh ở (340, 385), bán kính 98. Trạm ở (360, 460), bán kính 44. Linh Đài ở (1260, 595), bán kính 70. Máy chủ kiểm controller đã ACK, lease, map, khoảng cách, đường nhìn, HP dương và Z ≤ 24 bằng trạng thái server. Kiểm tra được lặp khi giao dịch chờ đến lượt ghi. Hộp thoại dùng cơ chế neutralize hiện có, trả focus Canvas khi đóng và tự đóng khi rời phạm vi. Server tiếp tục mô phỏng.

Client mới thương lượng `ggd-auth-character-v1-compact-quests-1` và dùng `quest_action` với ID trong catalog. `quest_state` gửi sau ACK, theo phản hồi và khi trạng thái đổi. ID yêu cầu ghép phản hồi với điều khiển DOM đang đợi. Codec snapshot và client cũ dùng hợp đồng trước đó. Bản đồ nhỏ và marker lấy tọa độ từ dữ liệu map tĩnh. [Hợp đồng mạng](../NETWORK_PROTOCOL.md)

## Lưu tiến độ và cấp thưởng

Migration 008 thêm `character_quests` với một dòng trên cặp nhân vật–nhiệm vụ, số lượng mục tiêu theo thứ tự, dấu thời gian nhận/hoàn thành và UUID hoàn thành. Trạng thái khả dụng, đang làm, sẵn sàng trả và đã hoàn thành được chiếu từ dữ liệu đó và điều kiện tiên quyết. UUID hoàn thành v8 có unique constraint. Đời quái dùng UUID v4. Cả hai ghi vào `character_experience_rewards`.

Máy chủ chỉ chụp điều kiện Q002 cho controller kết liễu hợp lệ khi thấy quest đã nhận qua bản chiếu đã commit. Giao dịch XP quái kiểm lại mục tiêu tiếp theo, loại quái và Bích Lâm. Chỉ lượt chèn UUID quái mới mới được cập nhật mục tiêu. Khi hai người đánh cùng mục tiêu, đòn kết liễu do mô phỏng server quyết định có cả EXP quái và tín chỉ mục tiêu. Đòn hỗ trợ và tiến trình nhóm nằm ngoài lát cắt.

Trả nhiệm vụ khóa dòng nhân vật theo ID/chủ/map, kiểm mục tiêu và level/EXP kỳ vọng, rồi ghi ledger, EXP và dấu hoàn thành trong cùng giao dịch. Nếu mất xác nhận COMMIT, lượt thử lại đối chiếu dấu hoàn thành với ledger của đúng nhân vật. Cùng yêu cầu nhận kết quả đã xác nhận mà không ghi XP lần nữa. Yêu cầu trả lặp thông thường chỉ trả trạng thái hiện tại. Autosave dùng CAS phiên bản cũ trên tập cột vị trí riêng. Hàng đợi dùng chung với EXP quái có tối đa 64 chủ, 4 công việc mỗi chủ, 2 công việc nền đồng thời và tối đa 4 lần thử. Phần thưởng/tiến độ chỉ hiện sau khi xác nhận. Một tiến trình dừng trước COMMIT có thể mất sự kiện chưa ghi.

`ggd_dev` vẫn ở 006, còn chờ DSN migration riêng hợp lệ. Để sử dụng persistent về sau, kiểm trạng thái, chạy `npm.cmd run db:migrate` với danh tính migration được phép để áp dụng 007 và 008, rồi chạy `npm.cmd run dev`. Nếu chuyển sang role hạn chế trong đợt được duyệt, runtime cần quyền SELECT/INSERT trên bảng nhiệm vụ và UPDATE các cột `objective_counts`, `completed_at`, cùng các quyền ledger và level/EXP đã nêu ở 007. Phase 3 vẫn **CONDITIONALLY ACCEPTED**. [Roadmap](../ROADMAP.md)

## Kiểm chứng

- Typecheck và build đạt. `npm.cmd test` đạt 191/191 và `npm.cmd run test:db` đạt 63/63 trên PostgreSQL 18.6.
- Chrome 158 headless điều khiển bằng CDP, đi qua chuỗi bằng phím và giao diện DOM trong 49,90 giây. Kiểm phím di chuyển và Tam Kiếm Trận trong đối thoại, reconnect ở Q002 1/3, yêu cầu trả Q001 lặp và nhận lại nhật ký đã commit từ tiến trình backend mới sau restart. Kiểm PostgreSQL độc lập cho ba thưởng nhiệm vụ, ba thưởng quái, cấp 5 và 75 EXP dư.
- Hồi quy SQL bao gồm nâng cấp 007 → 008, hai nhân vật, ghi đồng thời với vị trí, rollback và mất xác nhận COMMIT mô phỏng sau giao dịch thật. Kiểm thử chơi Bích Lâm dùng fixture cô lập. Bao phủ browser là tự động local.
- Loopback sau admission đạt 2 client trong 15,09 giây với 604 snapshot, 8 client trong 15,08 giây với 2.408 snapshot và 64 client trong 15,11 giây với 19.328 snapshot. Mỗi lượt ghi một phần thưởng Q001 và một phần thưởng quái. Cả ba lượt có 0 lỗi frame và 0 đóng ngoài dự kiến. Lượt 8 client có 5 Bích Lâm và 3 Đấu trường. Lượt 64 có 32 checkpoint vị trí của nhân vật thuộc Bích Lâm.
- Launcher mặc định phục vụ ở cổng 5174, áp dụng 008 cho schema vừa tạo và dọn schema khi thoát có kiểm soát.
- Tái chạy browser bằng `node --env-file=.env.local scripts/benchmark/quest-world-browser.mjs`. Tái chạy WebSocket bằng `node --env-file=.env.local scripts/benchmark/rpg-world-multiplayer.mjs 2 --quests`. Dùng tham số 8 hoặc 64 cho hồi quy nhiều client.
- Chưa có quest lặp, chia tín chỉ nhóm, phần thưởng vật phẩm, đột phá, check WAN, hoặc nghiệm thu trình đọc màn hình.
