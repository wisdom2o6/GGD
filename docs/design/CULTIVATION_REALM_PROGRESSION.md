# Package 04 · Tu luyện tại Linh Đài

Chạy fixture bằng `node --env-file=.env.local scripts/play-rpg-fixture.mjs` và mở `http://127.0.0.1:5174`. Vào Bích Lâm, hoàn thành Q001–Q003 và trả Q003 cho Mộc Linh. Hạ Linh Thú, nhấn **G** trong phạm vi chiến lợi phẩm để nhặt Linh Thảo, Linh Thạch và Linh Thú Hạch khi rơi. Tại Linh Đài trên đường phía đông, nhấn **F**, chọn **Tu luyện tại Linh Đài**, rồi chọn **Tu luyện** hoặc **Đột phá**. **Escape** đóng bảng và trả focus về sân chơi. Bảng chỉ số nhân vật trong HUD cho xem cảnh giới, phần cộng tu luyện và số mốc kinh mạch đã mở.

## Cảnh giới, chi phí và chỉ số

Thứ tự là Luyện Khí 1–9 → Trúc Cơ 1–9 → Kim Đan 1–9. Từ tầng 9 chỉ có thể lên tầng 1 của cảnh giới kế tiếp. Đích tối đa là Kim Đan 9. Máy chủ đối chiếu mã, thứ tự `rank_order` và `max_stage` trong catalog `realms`. Level nhân vật và EXP tiếp tục dùng tiến trình riêng với trần level phát triển 100.

Ở cấu hình phát triển 1, với `r` là thứ tự cảnh giới bắt đầu từ 0 và `s` là tầng nguồn 1–8:

| Điều kiện | Tăng một tầng |
| --- | --- |
| Cấp nhân vật | `2 + floor((s - 1) / 3) + 3r` |
| Linh Thảo | `1 + floor((s - 1) / 3) + r` |
| Linh Thạch | `5(r + 1) + 2(s - 1)` |
| Linh Thú Hạch | 0 |

| Đột phá | Cấp | Linh Thảo | Linh Thạch | Linh Thú Hạch |
| --- | ---: | ---: | ---: | ---: |
| Luyện Khí 9 → Trúc Cơ 1 | 10 | 5 | 30 | 2 |
| Trúc Cơ 9 → Kim Đan 1 | 20 | 10 | 60 | 3 |

Mọi lượt đủ điều kiện tiến đúng một bước. Với `t` là số bước từ Luyện Khí 1 và `b` là số lần đột phá, phần cộng là `3t + 10b` sinh lực tối đa, `2t + 5b` linh lực tối đa, `floor(t / 2) + 2b` công và `floor(t / 3) + b` thủ. Máy chủ tính lại từ chỉ số gốc, level, trang bị và cảnh giới. Sát thương gây/nhận và trần sinh lực/linh lực dùng chỉ số hiệu dụng trong mô phỏng Bích Lâm. Khi áp dụng trạng thái lên thực thể đang sống, tài nguyên hiện tại được giữ và giới hạn theo trần mới. Lượt tạo thực thể mới dùng quy tắc khởi tạo sinh lực/linh lực hiện hành.

Đan Điền, Nhâm Mạch, Đốc Mạch, Xung Mạch, Đới Mạch và Chu Thiên có ID ổn định, mốc cảnh giới/tầng và điều kiện nút trước. Server suy ra các nút đã mở từ trạng thái đã commit. Các mốc hiện chỉ biểu thị tiến độ. Phân bổ điểm thủ công, cấp của từng nút và chỉ số riêng theo nút/hệ phái vẫn là phần FR60 cần triển khai.

## Phạm vi tương tác và giao dịch

- Lượt mới yêu cầu controller đã ACK với lease còn hiệu lực tại Bích Lâm, cửa sổ tương tác Linh Đài còn mở và nhân vật còn sống trong bán kính 70, cao độ tối đa 24, có đường nhìn. Server chỉ cho thao tác ở `IDLE` hoặc `MOVE` và sau 3 giây kể từ lần gây hoặc nhận sát thương gần nhất. Mở bảng xóa input đang giữ và gửi hướng 0. Mô phỏng và chiến đấu tiếp tục trong khi bảng mở.
- Hàng đợi chung của nhân vật thực thi ngoài tick. PostgreSQL khóa đúng dòng theo chủ và map lưu trữ, kiểm cảnh giới/tầng nguồn, Q003 đã trả, cấp, ví BIGINT và vật liệu. Linh Thảo và Linh Thú Hạch được trừ theo thứ tự ô túi tăng dần. Ví, túi, `characters.realm_id`, `realm_stage` và biên nhận commit cùng nhau. Khóa dùng chung với nhặt loot, shop, EXP, dùng và trang bị vật phẩm. CAS vị trí dùng version hiện hành và ghi riêng các cột vị trí.
- Biên nhận trên `character_inventory_operations` của migration 009 có fingerprint `cultivation:1:<realm nguồn>:<tầng nguồn>`. UUID gắn với nhân vật và loại thao tác trong sổ dùng chung. Yêu cầu trùng đọc lại kết quả của bước gốc. Yêu cầu khác UUID nhưng dùng cùng nguồn cũ bị từ chối sau lần commit đầu. Biên nhận giữ theo vòng đời nhân vật. Cột cảnh giới và checksum của các migration hiện hành được dùng trực tiếp.
- Khi mất xác nhận COMMIT, tác vụ chuyển sang tra cứu biên nhận dưới cùng khóa. Khi tra cứu hoàn tất và chưa có biên nhận, người chơi có thể gửi lại cùng UUID. Nếu cơ sở dữ liệu còn gián đoạn, bảng giữ lượt chờ trong `sessionStorage` của tab và cho **Kiểm tra biên nhận**. Sau reconnect có thể mở lại Linh Đài để kiểm tra. Truy vấn biên nhận chỉ đọc theo nhân vật đang điều khiển. Callback cũ chỉ cập nhật thực thể đã giữ và không gửi qua controller mới. Lượt vào mới tải cảnh giới và túi đã commit từ PostgreSQL.

## Kiểm chứng ngày 15/12/2026

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/quest-world-browser.mjs benchmarks/results/cultivation/browser --cultivation
foreach ($clients in 2, 8, 64) {
  node --env-file=.env.local scripts/benchmark/rpg-world-multiplayer.mjs $clients benchmarks/results/cultivation/multiplayer --cultivation
}
```

Typecheck và build đạt. Bộ thường đạt **199/199**, PostgreSQL/WebSocket đạt **80/80**. Fixture SQL gieo sẵn cấp/tầng cao để kiểm hai đột phá, Kim Đan 9, rollback và phối hợp với mua, nhặt, EXP và CAS vị trí. Ca mất xác nhận COMMIT ghi thật trước khi mô phỏng việc không nhận được xác nhận. Test mô phỏng chiến đấu xác nhận phần cộng tầng 4 gây thêm và nhận bớt 1 sát thương so với tầng 1. Ca Chrome riêng đi qua tiến trình người chơi từ Q001 đến Q003, không gieo sẵn cấp hay nguyên liệu.

Chrome 159 headless hoàn thành cả ba nhiệm vụ, hạ ba Linh Thú, nhặt 5 Linh Thạch và 1 Linh Thảo, lên Luyện Khí 2 và mở Nhâm Mạch. Snapshot xác nhận trần sinh lực 124 → 127 và trần linh lực 116 → 118. Ví và Linh Thảo về 0. Ca cố ý bỏ phản hồi tu luyện khôi phục cùng UUID sau reconnect. Ca thiếu tiền giữ nguyên tầng và tài nguyên. Sau về roster, vào lại và khởi động lại backend, SQL đối chiếu tầng 2, ví 0, Linh Thảo 0 và đúng một biên nhận. [Kết quả Chrome](../../benchmarks/results/cultivation/browser/2026-12-15T08-52-15-274Z/results.json) · [Yêu cầu](../../benchmarks/results/cultivation/browser/2026-12-15T08-52-15-274Z/cultivation-requirements.png) · [Khôi phục biên nhận](../../benchmarks/results/cultivation/browser/2026-12-15T08-52-15-274Z/cultivation-receipt-recovered.png) · [Thiếu Linh Thạch](../../benchmarks/results/cultivation/browser/2026-12-15T08-52-15-274Z/cultivation-insufficient-funds.png)

Các lượt 2/8/64 client dùng một nhân vật fixture đủ Q003, cấp và tài nguyên để kiểm Linh Đài trong khi các socket gửi input. Ca đồng thời xác nhận hai phản hồi của UUID trùng, một yêu cầu khác bị từ chối do nguồn cũ, đúng một lần trừ tài nguyên, và nhân vật ngoài phạm vi bị từ chối khi mở bảng hoặc đọc biên nhận của người khác. Các lượt cũng kiểm snapshot theo map, input, thưởng quái, checkpoint và resume.

| Loopback | Thời gian | Snapshot nhận | Lỗi frame / ngắt ngoài dự kiến | Bằng chứng |
| --- | ---: | ---: | ---: | --- |
| 2 client | 30,096 giây | 1.204 | 0 / 0 | [JSON](../../benchmarks/results/cultivation/multiplayer/2-clients-2026-12-15T08-54-19-995Z.json) |
| 8 client | 30,079 giây | 4.813 | 0 / 0 | [JSON](../../benchmarks/results/cultivation/multiplayer/8-clients-2026-12-15T08-54-51-028Z.json) |
| 64 client | 30,090 giây | 38.528 | 0 / 0 | [JSON](../../benchmarks/results/cultivation/multiplayer/64-clients-2026-12-15T08-55-23-830Z.json) |

Phạm vi bằng chứng là Chrome tự động, fixture PostgreSQL và loopback ngắn. Cân bằng người chơi thật, hỗ trợ trình đọc màn hình, kinh mạch phân bổ điểm và năng lực production vẫn chờ kiểm chứng. Phase 3 tiếp tục **CONDITIONALLY ACCEPTED** với các hạng mục 3.7D còn mở. `ggd_dev` ở mốc 006 theo baseline báo cáo.
