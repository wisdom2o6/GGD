# Package 03B · Cửa hàng Mộc Linh

Tại Bích Lâm, hạ Linh Thú và nhấn **G** để nhặt Linh Thạch trong phạm vi. Đến gần Mộc Linh, nhấn **F**, chọn **Cửa hàng Mộc Linh**, chọn món và số lượng, rồi chọn **Xem lại đơn mua** và **Xác nhận mua**. **Escape** đóng cửa hàng và đưa focus về sân chơi. **B** mở túi để dùng đan hoặc trang bị, **C** mở bảng trang bị và **J** mở nhật ký. Cửa hàng đặt hướng di chuyển về 0 và xóa thao tác đang đệm khi mở. Thế giới tiếp tục mô phỏng.

## Danh mục và nhịp chơi thử

`moc-linh-supplies` gắn với `moc-linh` tại `JADE_FOREST`. Giá dưới đây là cấu hình phát triển tại [shop.ts](../../src/server/characters/shop.ts).

| Mặt hàng | Linh Thạch / món | Số lượng tối đa / lượt | Cấp tối thiểu | Số Linh Thú cho một món |
| --- | ---: | ---: | ---: | ---: |
| Hồi Sinh Đan | 5 | 20 | — | 1 |
| Hồi Linh Đan | 5 | 20 | — | 1 |
| Linh Thảo | 3 | 20 | — | 1 |
| Thanh Phong Kiếm | 15 | 1 | 1 | 3 |
| Thanh Mộc Y | 12 | 1 | 1 | 3 |
| Tụ Linh Ngọc | 18 | 1 | 1 | 4 |

Ước tính bắt đầu từ ví rỗng và nhặt đủ 5 Linh Thạch từ mỗi Linh Thú đủ điều kiện trước hạn 30 giây. Mua cả ba trang bị cần 45 Linh Thạch, tương ứng 9 Linh Thú. Linh Thảo vẫn rơi một cây mỗi lần đủ điều kiện và Linh Thú Hạch nằm ngoài danh mục. Hành trang miễn phí vẫn được nhận một lần khi nhân vật có ít nhất 5 Linh Thạch. Ca Chrome nhận hành trang trước khi dùng 5 Linh Thạch mua đan.

## Giao dịch và phục hồi

- Server kiểm tra AUTH/JOIN/ACK, lease và đúng controller của nhân vật tại Bích Lâm. Cửa hàng mở khi nhân vật còn sống, ở trong bán kính 98, cao độ tối đa 24 và có đường nhìn tới Mộc Linh. Rời phạm vi, gửi lệnh đóng hoặc mất controller kết thúc lượt tương tác. Kiểm tra được lặp trước khi ghi và trước khi gửi COMMIT. Lệnh đã gửi COMMIT được giải quyết qua biên nhận.
- Hàng đợi dùng chung với loot, nhiệm vụ và thao tác túi giới hạn 2 công việc đồng thời, 64 chủ và 4 công việc mỗi chủ. PostgreSQL chạy ngoài vòng mô phỏng. Giao dịch lấy khóa dòng theo UUID nhân vật, tài khoản và map lưu trữ, dùng chung với kho đồ và cấp thưởng. Vị trí Bích Lâm của khách tham quan vẫn do server mô phỏng dù checkpoint lưu Đấu trường.
- Server tính tổng bằng BIGINT, kiểm số dư và lập phương án gộp stack/ô trống trước khi ghi. Thêm hàng, trừ ví và ghi biên nhận cùng commit. Túi đầy kể cả khi chỉ thiếu chỗ cho một phần đơn sẽ giữ nguyên ví, túi và biên nhận. Túi và số dư hiển thị được lấy từ `inventory_state` đã xác nhận.
- Dùng bảng `character_inventory_operations` đã có từ migration 009. UUID duy nhất trên mỗi nhân vật trong sổ thao tác dùng chung. Fingerprint mua lưu loại thao tác, shop, item, số lượng và tổng tiền tại commit. Gửi lại UUID và thông số cũ đọc biên nhận và trạng thái ví/túi mới nhất. Dùng lại UUID cho thông số hoặc thao tác khác bị từ chối. Biên nhận thành công được giữ suốt vòng đời nhân vật, không có TTL trong gói này. Xóa nhân vật sẽ xóa biên nhận theo khóa ngoại.
- Khi mất xác nhận COMMIT, server thử đọc lại biên nhận dưới cùng khóa nhân vật. Có biên nhận thì đồng bộ dữ liệu đã ghi. Nếu đã đọc được và vắng biên nhận, người chơi có thể chọn gửi lại cùng UUID. Nếu vẫn chưa đọc được, giao diện hiện **Kiểm tra giao dịch**. Lượt chờ được giữ trong bộ nhớ và `sessionStorage` theo nhân vật. Mở lại cửa hàng trong cùng tab sau reconnect sẽ truy vấn UUID cũ. Việc truy vấn chỉ đọc và chỉ trả biên nhận của nhân vật đang điều khiển. Nếu tab hoặc bộ nhớ phiên bị mất, lần vào mới vẫn tải ví và túi đã commit. Callback từ controller cũ không phát phản hồi sang controller mới.
- `readEconomy()` và báo cáo dừng backend ghi tổng Linh Thạch xác nhận qua nhặt loot, tổng chi và số món đã mua, lý do từ chối, số yêu cầu mua trùng và kết quả đối soát COMMIT. Đây là bộ đếm theo tiến trình, không ghi danh tính. PostgreSQL giữ biên nhận để đối chiếu khi cần thống kê bền vững, kể cả khi tiến trình dừng trước lúc cập nhật bộ đếm.

## Chạy và kiểm chứng ngày 15/12/2026

```powershell
node --env-file=.env.local scripts/play-rpg-fixture.mjs
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/inventory-browser.mjs benchmarks/results/shop/browser --shop
foreach ($clients in 2, 8, 64) {
  node --env-file=.env.local scripts/benchmark/rpg-world-multiplayer.mjs $clients benchmarks/results/shop/multiplayer --inventory --shop
}
```

Launcher trả trang chơi ở `http://127.0.0.1:5174` và dọn schema fixture khi dừng. Typecheck và build đạt. Bộ thường đạt 196/196, bộ PostgreSQL/WebSocket đạt 74/74. PostgreSQL kiểm số dư sát trần BIGINT, túi đầy, rollback khi thu hồi quyền, gộp stack, mua và nhặt đồng thời, UUID trùng hoặc xung đột và hai nhánh phục hồi lỗi COMMIT mô phỏng. Nhánh có biên nhận ghi thật vào fixture trước khi mô phỏng mất xác nhận. Nhánh thiếu biên nhận chỉ ghi khi thử lại cùng UUID một cách tường minh.

Chrome 159 headless hạ Linh Thú, nhặt 5 Linh Thạch, nhận hành trang, mua Hồi Linh Đan, bỏ phản hồi mua có chủ đích và xác nhận lại cùng UUID sau reconnect. Ví giảm 5 → 0, stack đan tăng một. Mua Thanh Mộc Y thất bại vì thiếu Linh Thạch, ví và túi giữ nguyên. Trang bị Thanh Phong Kiếm tăng công 12 → 17. Sau khi khởi động lại backend, Chrome tải ví và trang bị đã commit, PostgreSQL xác nhận đúng một biên nhận mua cùng dữ liệu ví, túi và biên nhận dùng đan. Lượt Chrome đầu thất bại ở bước bấm nút trước khi hội thoại đến. Lượt đạt đã chờ hội thoại được server xác nhận. [Kết quả và ảnh](../../benchmarks/results/shop/browser/2026-12-15T08-20-52-181Z/results.json) · [Xác nhận đơn](../../benchmarks/results/shop/browser/2026-12-15T08-20-52-181Z/shop-confirmation.png) · [Phục hồi biên nhận](../../benchmarks/results/shop/browser/2026-12-15T08-20-52-181Z/shop-recovered-purchase.png) · [Thiếu Linh Thạch](../../benchmarks/results/shop/browser/2026-12-15T08-20-52-181Z/shop-insufficient-funds.png) · [Trang bị sau khởi động lại](../../benchmarks/results/shop/browser/2026-12-15T08-20-52-181Z/equipment-restored.png) · [Lượt Chrome đầu](../../benchmarks/results/shop/browser/2026-12-15T08-16-30-424Z/results.json)

| Loopback | Thời gian | Snapshot nhận | Lỗi frame / ngắt ngoài dự kiến | Bằng chứng |
| --- | ---: | ---: | ---: | --- |
| 2 client | 15,09 giây | 604 | 0 / 0 | Rời phạm vi đóng shop, chặn mua từ xa, UUID mua trùng chỉ trừ một lần, nhân vật khác không đọc được biên nhận. [JSON](../../benchmarks/results/shop/multiplayer/2-clients-2026-12-15T08-23-33-367Z.json) |
| 8 client | 15,07 giây | 2.416 | 0 / 0 | Map hỗn hợp, tải catalog, chặn thiếu tiền, nhận thưởng, resume và checkpoint. [JSON](../../benchmarks/results/shop/multiplayer/8-clients-2026-12-15T08-23-49-696Z.json) |
| 64 client | 15,14 giây | 19.392 | 0 / 0 | Bích Lâm, tải catalog và chặn thiếu tiền trong lượt hồi quy mạng có input trên tất cả socket. [JSON](../../benchmarks/results/shop/multiplayer/64-clients-2026-12-15T08-20-12-743Z.json) |

Phạm vi kiểm chứng gồm Chrome tự động và loopback ngắn. Cân bằng với người chơi thật, trình đọc màn hình và năng lực production vẫn chờ kiểm chứng. Q004 và tách stack còn mở. Phase 3 giữ **CONDITIONALLY ACCEPTED** với các hạng mục 3.7D. Kiểm chứng DB dùng schema fixture. `ggd_dev` giữ mốc 006 theo baseline của gói.
