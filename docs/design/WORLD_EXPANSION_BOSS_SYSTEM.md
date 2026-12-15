# Package 06 · Thế giới liên vùng và Huyền Cơ Khôi Lỗi

Chạy `node --env-file=.env.local scripts/play-rpg-fixture.mjs` và mở `http://127.0.0.1:5174`. Tạo hoặc chọn nhân vật, bấm **Vào Bích Lâm**, rồi dùng **F** tại cổng. **M** mở bản đồ liên vùng. **G** nhặt chiến lợi phẩm. Máy chủ tiếp tục mô phỏng khi mở các bảng.

## Bản đồ và hành trình

| Bản đồ | Kích thước | Tương tác |
| --- | ---: | --- |
| Đấu trường | 1280 × 720 | Lối vào riêng từ danh sách nhân vật |
| Bích Lâm | 2400 × 2400 | Cổng phía tây cạnh Trạm dẫn đường đi Thiên Cơ Thành. Cổng phía đông đi Huyền Cơ Di Tích |
| Thiên Cơ Thành | 2400 × 2400 | Quảng trường, Tư Nam, thương nhân dùng bảng giá và giao dịch shop hiện có, cổng trở về Bích Lâm |
| Huyền Cơ Di Tích | 3200 × 3200 | Hành lang đá, trạm khảo sát, ba vệ binh, một tinh anh, điện boss và cổng trở về Bích Lâm |

Di tích yêu cầu Q003 **đã hoàn thành**, cấp 5 và Luyện Khí tầng 2 trở lên. Máy chủ đối chiếu bản chiếu tiến trình đã commit. Khoảng cách cổng tối đa 84 đơn vị, có kiểm tra đường nhìn, còn sống, đang ở mặt đất, không đang thi triển hay còn hiệu ứng chiến đấu do mình tạo, và đã qua 5 giây kể từ giao tranh. Thành chặn khởi phát đòn tấn công, đỡ đòn và chiêu gây hiệu ứng. Nhảy, lướt, giao dịch và tương tác dùng điều khiển hiện có.

Mỗi vùng có một `GameWorld` chạy cùng nhịp, có hình học và tập thực thể riêng. Trần 64 nhân vật, 384 phi kiếm/đạn, mỗi chủ tối đa một trận, giới hạn transport và hàng đợi DB được chia sẻ. Portal xác nhận ô vào trước khi đổi thực thể giữa hai map. Máy chủ bỏ thao tác cũ và giữ HP, MP, thời điểm hồi chiêu, trang bị cùng tiến trình. Resume trong retention giữ thực thể và map đích, kể cả khi mất kết nối trước ACK. Sau khi mất thực thể hoặc restart, lối vào Bích Lâm tạo lượt mới. Khách từ Đấu trường giữ checkpoint gốc. Nhân vật lưu tại Bích Lâm giữ tọa độ Bích Lâm cuối cùng trong thời gian đi vùng khác. Migration 011 bổ sung hai hàng catalog và miền tọa độ chiến lợi phẩm cho hai vùng PvE.

## Quái, boss và phần thưởng

| Định nghĩa | HP | Công / thủ | Tốc độ / tầm phát hiện / lãnh địa | Hồi đòn / hồi sinh | EXP | Rơi |
| --- | ---: | --- | --- | --- | ---: | --- |
| Cơ Giới Hộ Vệ | 160 | 20 / 4 | 115 / 290 / 420 | 1,6 s / 20 s | 65 | 8 Linh Thạch, 1 Linh Thú Hạch |
| Huyền Linh Vệ | 280 | 28 / 6 | 125 / 320 / 460 | 2,1 s / 28 s | 100 | 12 Linh Thạch, 1 Linh Thú Hạch |
| Huyền Cơ Khôi Lỗi | 1500 | 36 / 8 | 135 / 500 / 540 | 2,4 s (pha 3 là 1,75 s) / 90 s | 350 | 30 Linh Thạch, 3 Linh Thú Hạch |

Boss theo trạng thái đứng, đuổi, chuẩn bị, đánh, thu chiêu, quay về, gục và hồi sinh. Trên 70% HP chỉ đánh gần. Từ 70% HP bắt đầu xen sóng xung kích bán kính 235 với đòn gần bán kính 116. Từ 30% HP rút ngắn hồi đòn. Cảnh báo boss kéo dài 0,85 giây, pha active 0,12 giây và thu chiêu 0,9 giây. Tinh anh báo trước 0,65 giây, bán kính 95. Máy chủ chốt một lần tiếp xúc trên mỗi mục tiêu khi đòn kích hoạt, kiểm cao độ, lãnh địa và vật cản. Né, parry và giảm sát thương dùng cơ chế chiến đấu hiện có. Boss có một thực thể cố định và cấp UUID mới mỗi đời.

| Nhiệm vụ | Nội dung | EXP |
| --- | --- | ---: |
| Q005 · Đường đến Thiên Cơ Thành | Sau Q003, nhận từ Mộc Linh, gặp và báo lại Tư Nam | 30 |
| Q006 · Bí mật Huyền Cơ | Sau Q003 và Q005, kết liễu ba vệ binh/tinh anh tại di tích, trả Tư Nam | 120 |
| Q007 · Huyền Cơ thức tỉnh | Sau Q006, kết liễu boss và báo Tư Nam | 200 |

UUID đời quái làm khóa ledger cho EXP, tiến độ và kết quả rơi. Quái gục vẫn thưởng theo đòn kết liễu. Q007 chỉ ghi công cho người kết liễu đã nhận nhiệm vụ tại thời điểm đó. Chiến lợi phẩm có chủ, có map, hết hạn sau 30 giây và dùng sức chứa hiện hành của luật loot. Trường hợp vượt trần drop giữ EXP đã commit. Một lần dừng tiến trình trước COMMIT có thể làm mất sự kiện còn trong hàng đợi. Q004 vẫn là nội dung chưa hoàn tất.

## Mạng và bằng chứng

Subprotocol `ggd-auth-character-v1-compact-world-1` xác nhận vùng và thực hiện `map_travel` → `map_transition` → snapshot đích → `initial_sync`/ACK → `map_ready`. Lệnh nhập mang thế hệ map. Snapshot mang mã vùng và tick toàn tiến trình. Client xóa nội suy và hiệu ứng khi chuyển, bỏ frame sai vùng hoặc tick cũ. Tài nguyên tĩnh lấy từ catalog đã đóng gói. Nhật ký, ví và túi đi theo thông điệp trạng thái khi cần. [Giao thức](../NETWORK_PROTOCOL.md)

| Fixture loopback | Thời lượng | Snapshots | Tick p95/p99 | Chuyển vùng | Đỉnh người Bích Lâm / Thành / Di Tích |
| --- | ---: | ---: | ---: | ---: | --- |
| 3 client hỗn hợp | 55,009 s | 3.300 | 0,74 / 0,92 ms | 2 trong cửa sổ đo | 2 / 0 / 3 |
| 8 client | 25,009 s | 4.000 | 1,15 / 1,40 ms | 40 | 7 / 2 / 5 |
| 64 client | 120,006 s | 153.600 | 4,51 / 5,45 ms | 1.912 | 63 / 21 / 23 |

Ba lượt có 0 lỗi frame, 0 ngắt kết nối ngoài dự kiến, 0 tick/callback overrun và xấp xỉ 60 tick/s. Lượt 64 kiểm 141.452 lần đọc snapshot theo vùng, đạt 1.280 snapshot/s và 10,753 MB/s payload, ghi 32 phần thưởng, 68 claim và 41 nhân vật có checkpoint. Đỉnh toàn tiến trình là 64 nhân vật, 18 đạn, 4 trận, 21 chủ có thưởng đang đợi và 2 job lưu vị trí hoạt động. Lượt 8 lặp lại với kiểm tra cô lập ngay trong lúc chờ ACK cho kết quả 3.992 snapshot, 40 lượt chuyển, p95/p99 1,41/1,72 ms, 7 phần thưởng và 19 claim trong 25,010 giây. Lượt 3 dùng chỉ số phát triển tăng có ghi nhãn, quan sát đủ ba pha và cả ba hệ cùng gây sát thương, sống qua đòn trúng. Các kết quả là loopback tự động.

## Kiểm chứng trên trình duyệt và các lượt thử lại

Chrome headless tạo Pháp Tu bằng giao diện. Fixture đánh dấu Q001–Q003 hoàn thành, đặt cấp 5, Luyện Khí tầng 2, 20 Linh Thạch và tăng chỉ số để chạy ca boss có kiểm soát. Chuỗi qua cả hai cổng, mua một Hồi Linh Đan, hoàn thành Q005–Q007, hạ vệ binh, tinh anh và boss, nhặt 30 Linh Thạch và 3 Linh Thú Hạch, trở về thành và resume cùng thực thể. Sau khi khởi động lại backend trên cùng schema, lượt mới về Bích Lâm và kiểm tra lại nhiệm vụ, ví, vật phẩm, một dòng EXP boss và hai claim. Cổng fixture 5174 trả HTTP 200 trong lượt kiểm tra riêng.

* `npm.cmd run typecheck`, `npm.cmd run build`, `npm.cmd test` (214/214), `npm.cmd run test:db` (83/83) đã qua.
* Kết quả JSON và PNG nằm trong `benchmarks/results/world-expansion`. Các lượt Chrome thất bại được giữ lại cùng lỗi thực tế. Đã bỏ mục subprotocol trùng, chỉnh đường đi fixture theo phạm vi NPC/cổng và va chạm, rồi dùng luồng về danh sách trước khi restart. Bộ DB cũng lưu nguyên tắc nâng cấp ở từng mốc fixture và kiểm tra Q005 khả dụng sau Q003. Lượt kiểm launcher chạy cùng migration trả `MIGRATION_BUSY`, lượt tuần tự thành công.
* Phạm vi minh chứng là Chrome/loopback, dữ liệu và sức mạnh phát triển có kiểm soát. Chưa kiểm tra cân bằng với chỉ số mặc định, khả năng truy cập bằng trình đọc màn hình, WAN hoặc production.

Phase 3 giữ **CONDITIONALLY ACCEPTED** theo các cổng 3.7D trong roadmap.
