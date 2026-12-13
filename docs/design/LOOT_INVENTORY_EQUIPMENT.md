# Chiến lợi phẩm, túi đồ và trang bị

## Chơi thử

```powershell
node --env-file=.env.local scripts/play-rpg-fixture.mjs
```

Mở `http://127.0.0.1:5174`, vào Bích Lâm bằng Kiếm Tu và hạ Linh Thú trên đường phía đông. Bấm **G** để nhặt từng vật rơi gần nhất và **B** để xem túi. Sau khi có 5 Linh Thạch, trở về gần Mộc Linh và chọn **Nhận hành trang từ Mộc Linh** trong túi. Hành trang gồm kiếm, giáp, ngọc và mỗi loại đan một viên. Điều kiện số dư chỉ mở quyền nhận, ví giữ nguyên số dư. Bấm **C** để xem hoặc tháo trang bị. Escape đóng hộp thoại và trả focus Canvas. Túi và trang bị neutralize input trong lúc mở. Server tiếp tục tick.

Launcher dùng schema cô lập trong `TEST_DATABASE_URL`, áp dụng cả 009 và dọn dữ liệu chơi thử khi thoát có kiểm soát. Đấu trường và luyện tập offline tiếp tục chạy qua lối vào hiện có.

## Catalog phát triển

| Code | Tên | Stack | Hiệu lực |
| --- | --- | ---: | --- |
| LINH_THAO | Linh Thảo | 99 | Nguyên liệu phổ thông |
| LINH_THU_HACH | Linh Thú Hạch | 99 | Nguyên liệu không phổ thông |
| HOI_SINH_DAN | Hồi Sinh Đan | 20 | Hồi tối đa 30 HP khi còn sống |
| HOI_LINH_DAN | Hồi Linh Đan | 20 | Hồi tối đa 30 MP |
| THANH_PHONG_KIEM | Thanh Phong Kiếm | 1 | Vũ khí, +5 công |
| THANH_MOC_Y | Thanh Mộc Y | 1 | Áo giáp, +3 thủ |
| TU_LINH_NGOC | Tụ Linh Ngọc | 1 | Phụ kiện, +20 MP tối đa |

Trang bị thuộc tier không phổ thông, Kiếm Tu từ cấp 1. Icon là SVG cục bộ. Linh Thạch dùng ví BIGINT gửi dưới dạng chuỗi. Túi có 30 ô và tự xếp chồng khi nhận. Đổi ô trống và hoán đổi hai ô được ghi nguyên tử. Trang bị dùng ba ô riêng, thay đồ trả món trước về ô của món mới, còn tháo đồ cần ô trống. Lát cắt hiện chưa có tách stack qua UI.

Bích Lâm áp dụng công và thủ hiệu dụng vào công thức chiến đấu hiện có. Modifier giữ qua lên cấp, resume và vào mới. Khi trần HP/MP đổi, server giữ lượng hiện tại và kẹp nếu trần giảm. Tăng trần qua đeo đồ không bù HP/MP. Đan có cooldown dùng chung 1,8 giây. Server từ chối dùng khi nhân vật đã gục hoặc tài nguyên đích đang đầy.

## Loot và giao dịch

Đòn kết liễu hợp lệ giữ 45 EXP quái và quy tắc Q002. Linh Thú rơi 5 Linh Thạch và 1 Linh Thảo, có 35% rơi hạch và 30% rơi một trong hai loại đan với xác suất chia đều. Quyết định rơi dùng RNG server một lần cho job đời quái. Drop ID được dẫn xuất theo namespace loot, UUID đời quái và thứ tự rơi. Ledger EXP, loot và tín chỉ Q002 ghi cùng giao dịch. Nếu nhận lại UUID đã commit, server đọc kết quả đã ghi.

Drop chỉ gửi cho chủ, hết hạn sau 30 giây theo PostgreSQL và có tối đa 48 drop còn hiệu lực trên một nhân vật. Khi chạm giới hạn, lượt mới có thể chỉ ghi EXP. Điều kiện nhặt gồm đúng chủ, Bích Lâm, còn sống, Z ≤ 24, trong 90 đơn vị và có đường nhìn. Trong cùng khoảng cách, UI ưu tiên Linh Thạch rồi thứ tự ID. Túi đầy giữ vật rơi cho đến khi hết hạn. Dòng loot lưu trong DB nên admission có thể nạp lại phần chưa nhặt còn hạn. Qua restart, thời gian hết hạn tiếp tục trôi. Lịch sử loot đã hết hạn và biên nhận chưa có dọn định kỳ.

Migration 009 thêm catalog ràng buộc, kho đồ, ví và bảng biên nhận. Server khóa dòng nhân vật theo phạm vi ID/chủ/map trước khi xử lý. Một claim cập nhật ví hoặc kho đồ, đánh dấu drop và ghi biên nhận trong cùng giao dịch. Biên nhận khóa theo nhân vật và request UUID kèm fingerprint lệnh. Hai UUID nhặt cùng một drop chỉ có một lượt thành công. Gửi lại UUID đã commit trả trạng thái xác nhận. Giới hạn lượng đồ, số dư không âm, tính duy nhất của ô và loại trang bị được kiểm bằng SQL. Hàng đợi nền dùng chung với EXP/quest, với 2 công việc đồng thời và tối đa 4 mỗi chủ. Vị trí dùng CAS version hiện có. [Hợp đồng mạng](../NETWORK_PROTOCOL.md)

Dùng đan trừ một đơn vị và ghi biên nhận trước khi áp dụng hiệu lực. Khi mất ACK của COMMIT, job đang chạy xác minh biên nhận rồi mới thi hành hiệu lực một lần trên đúng đời thực thể còn sống. Nếu mất socket sau khi DB chấp nhận lệnh, thực thể còn retention vẫn có thể nhận hiệu lực. Đời mới, despawn hoặc tiến trình mới không phát lại HP/MP. Tiến trình dừng giữa commit và áp dụng có thể giữ việc trừ đan mà mất hồi phục runtime. Thao tác rollback không hồi HP/MP.

Q001–Q003 dùng luồng cũ. Hành trang một lần theo ví là đường nhận kiếm trong gói này. Q004 được để lại cho gói nhiệm vụ tiếp theo.

## Migration và kiểm chứng

`ggd_dev` còn ở 006. Đợt nâng cấp persistent cần danh tính migration hợp lệ áp dụng 007–009 trước khi mở backend mới. Nếu sau này dùng role hạn chế, cần quyền đọc các bảng mới, INSERT/UPDATE kho đồ, ví, drop và INSERT biên nhận cùng DELETE kho đồ khi stack đan hết. Phase 3 giữ **CONDITIONALLY ACCEPTED**. [Roadmap](../ROADMAP.md)

- Chrome 158 headless dùng giao diện thật để hạ quái, nhặt vật rơi, mở túi, nhận hành trang, đeo/tháo/lắp kiếm và dùng đan sau khi tiêu MP. Kiểm nhận lại dữ liệu sau reconnect, fresh admission và restart backend với cùng schema. Truy vấn DB đối chiếu 5 Linh Thạch, Linh Thảo, kiếm đang đeo và một biên nhận hiệu lực đan. Lượt túi đồ mất 8,44 giây. Hồi quy toàn chuỗi Q001–Q003 trên 009 mất 50,05 giây và vẫn đạt cấp 5, 75/120 EXP sau restart.
- Typecheck và build đạt. `npm.cmd test` đạt 194/194, PostgreSQL/WebSocket đạt 68/68 trên PostgreSQL 18.6. Có kiểm nâng cấp 008 → 009, ràng buộc stack, túi đầy giữ drop, claim đồng thời, hoán đổi rollback, phục hồi biên nhận và hiệu lực sống qua mất socket.
- Loopback 2 client chạy 15,079 giây và nhận 602 snapshot, xác nhận hai loot khác chủ và hai claim được commit. Lượt 8 client chạy 15,087 giây và nhận 2.413 snapshot. Lượt 64 client chạy 15,101 giây và nhận 19.328 snapshot, khoảng 1.280 snapshot/giây tổng cộng, 214,05 MB payload snapshot và 32 checkpoint vị trí Bích Lâm. Các lượt có 0 lỗi frame, 0 disconnect ngoài dự kiến, tối đa 2 drop quan sát trên một client và 0 job chờ ở lần lấy mẫu cuối. Lượt 8 và 64 mỗi lượt ghi một phần thưởng quái và hai drop theo roll của fixture.
- Tái chạy browser bằng `node --env-file=.env.local scripts/benchmark/inventory-browser.mjs`. Tái chạy loopback bằng `node --env-file=.env.local scripts/benchmark/rpg-world-multiplayer.mjs 2 --inventory`, đổi 2 thành 8 hoặc 64 để kiểm hồi quy nhiều socket.
- Kiểm chứng local có tự động hóa, chưa có kết quả WAN, playtest người thật hoặc khả năng tiếp cận bằng trình đọc màn hình.
