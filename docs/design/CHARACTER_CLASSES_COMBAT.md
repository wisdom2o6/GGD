# Package 05 · Hệ phái và chiến đấu Bích Lâm

Chạy `node --env-file=.env.local scripts/play-rpg-fixture.mjs`, mở `http://127.0.0.1:5174`, tạo nhân vật và chọn **Vào Bích Lâm**. Dùng **chuột trái** cho đòn chính, **2** cho chiêu đặc trưng, **F** để tương tác và **G** để nhặt. Sau khi nhặt đủ 5 Linh Thạch, mở **B** gần Mộc Linh để nhận hành trang miễn phí một lần, rồi trang bị vũ khí ứng với hệ phái. Đấu trường và chế độ luyện tập tiếp tục dùng chiến đấu Kiếm Tu.

## Hệ phái và chỉ số

| Hệ phái | Sinh lực | Linh lực | Công | Thủ | Tốc độ | Đòn chính / phím 2 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Kiếm Tu | 100 | 100 | 10 | 5 | 350 | Kiếm kích / Tam Kiếm Trận |
| Pháp Tu | 80 | 140 | 10 | 3 | 320 | Linh Quang / Huyền Linh Bạo |
| Trận Sư | 125 | 110 | 8 | 8 | 300 | Trận Ấn / Hộ Linh Trận |

Chỉ số khởi tạo dùng 0% chí mạng và hệ số chí mạng 1,5. API lấy profile theo mã hệ phái trong catalog và tạo nhân vật với thống kê trong cùng giao dịch. Thông số của nhân vật Kiếm Tu đã có được đọc từ bản ghi hiện hành. Nhân vật mới Pháp Tu và Trận Sư lưu vị trí tại Bích Lâm. Roster hiển thị giới hạn Đấu trường. EXP, level, Q001–Q003, ví, túi, shop, tu luyện và mốc kinh mạch tiếp tục dùng cùng luồng tiến trình.

Thanh Phong Kiếm, Thanh Linh Trượng và Huyền Trận Bàn đều cộng 5 công và dành cho hệ phái tương ứng. Cả ba dùng được Thanh Mộc Y (+3 thủ) và Tụ Linh Ngọc (+20 linh lực tối đa). Hai vũ khí mới lấy từ hành trang Mộc Linh. Shop giữ sáu sản phẩm hiện có. Migration **010** chỉ chèn hai item definition. Biên nhận hành trang, điều kiện giữ 5 Linh Thạch và các ràng buộc sở hữu dùng schema 009.

## Chiến đấu authoritative

Kiếm Tu tiếp tục dùng combo đất/không chiến, nhảy, dash, parry và Tam Kiếm Trận với chi phí **24 MP** khi thực sự xuất kiếm. Hai hệ mới dùng cùng cổng input, nhảy, dash và parry. Server ánh xạ hành động theo hệ phái đã xác thực. Cú đánh mới thi triển nếu còn sống, ở trạng thái đi/đứng, cao độ ≤24, hồi chiêu đã xong và đủ MP. Một lần kích hoạt tạo một đòn hoặc trận tại cuối khởi chiêu. Thu chiêu ngăn lặp sớm. Tác vụ bị gián đoạn trước lúc tạo hiệu ứng giữ nguyên MP.

| Kỹ năng | MP | Khởi chiêu / thu chiêu | Hồi chiêu | Điều kiện và hiệu ứng |
| --- | ---: | --- | --- | --- |
| Linh Quang | 0 | 0,12 / 0,53 giây | Nhịp 0,65 giây | Đạn tím, tầm 430, tốc độ 780, bán kính đạn 9, sát thương gốc 17 |
| Huyền Linh Bạo | 20 | 0,22 / 0,22 giây | 4 giây từ lúc xuất chiêu | Đạn tím, tầm 470, tốc độ 660, bán kính đạn 12. Chạm Linh Thú tạo vụ nổ bán kính 100, sát thương gốc 32, làm chậm 25% trong 2 giây |
| Trận Ấn | 0 | 0,15 / 0,55 giây | Nhịp 0,70 giây | Ấn vàng, mục tiêu hợp lệ gần nhất trong cung ±65°, tầm 116 cộng bán kính mục tiêu, sát thương gốc 21 |
| Hộ Linh Trận | 25 | 0,18 / 0,24 giây | 8 giây từ lúc đặt trận | Trận vàng tại vị trí server, bán kính 110, tồn tại 3 giây, giảm 35% sát thương đủ điều kiện cho chủ trận trong phạm vi |

Đạn phép quét đoạn di chuyển, dùng bán kính với vật cản và biên bản đồ, và kết thúc ở va chạm sớm nhất. Vụ nổ xử lý mỗi Linh Thú hợp lệ tối đa một lần và kiểm đường nhìn cho các mục tiêu phụ. Lần trúng mới đặt lại thời gian chậm tối đa 2 giây. Chậm tác động tốc độ di chuyển và hết hiệu lực khi thời gian kết thúc hoặc đời quái kết thúc. Đòn Kiếm Tu giữ phép tính và geometry cũ.

Sát thương Bích Lâm cộng phần công hiệu dụng vượt mốc 10 vào sát thương gốc, áp dụng chí mạng rồi trừ thủ quái. Linh Thú chỉ chết một lần cho mỗi UUID đời, và controller gây đòn kết liễu nhận EXP, loot và tiến độ quái của nhiệm vụ theo quy tắc hiện có. Với Hộ Linh Trận, server trừ thủ nhân vật trước, giảm phần còn lại 35%, làm tròn với tối thiểu 1, rồi áp dụng quy tắc trúng, dash và parry hiện hành. Cùng lúc tối đa một trận mỗi chủ, 64 trận trên Bích Lâm, 384 phi kiếm/đạn tổng cộng và 64 flash ngắn. Hiệu ứng không cấp hồi máu.

Mất controller hủy khởi chiêu, đạn đang bay và trận của chủ. Sát thương đã phát sinh và hiệu ứng chậm đã áp dụng tiếp tục theo thời hạn. Đời nhân vật còn giữ tiếp tục bị địch tấn công và giữ hồi chiêu. Gục hủy hiệu ứng và hồi chiêu tiếp tục đếm. Nếu quay lại Bích Lâm bằng một thực thể mới ngay sau rời thế giới, cooldown còn hạn được giữ theo ID nhân vật trong bộ nhớ tiến trình. HP/MP vẫn là trạng thái runtime. Khởi động lại máy chủ kết thúc các hiệu ứng runtime.

## Kiểm chứng

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
foreach ($school in 'SWORD_CULTIVATOR','SPELL_CULTIVATOR','FORMATION_MASTER') {
  node --env-file=.env.local scripts/benchmark/classes-browser.mjs $school
}
node --env-file=.env.local scripts/benchmark/classes-multiplayer.mjs 3 20
node --env-file=.env.local scripts/benchmark/classes-multiplayer.mjs 8 25
node --env-file=.env.local scripts/benchmark/classes-multiplayer.mjs 64 60
node --env-file=.env.local scripts/benchmark/classes-multiplayer.mjs 8 25 --sword-only
```

Typecheck và build đạt. Bộ thường đạt **207/207**, PostgreSQL/WebSocket đạt **82/82**. Test nâng cấp xác nhận giữ vũ khí đã sở hữu qua 009 → 010. Lệnh fixture trả trang chơi tại cổng 5174 và dọn schema thử khi dừng. Chạy serial các lượt dùng PostgreSQL vì migration dùng chung khóa advisory.

Ba lượt Chrome 159 dùng tài khoản khác nhau và tạo nhân vật qua UI. Q001–Q003 đã hoàn thành được gieo sẵn có đánh dấu. Mỗi nhân vật tự dùng đòn chính và chiêu đặc trưng, hạ Linh Thú, kiếm 45 EXP, nhặt Linh Thảo và 5 Linh Thạch, nhận/trang bị vũ khí, mở shop và lên Luyện Khí tầng 2. SQL xác nhận tầng, ví, EXP và vũ khí sau reconnect. Pháp Tu gây 30 sát thương với vụ nổ và áp chậm. Trận Sư nhận 3 sát thương trong trận, so với 4 ở ca mô phỏng cùng chỉ số ngoài hiệu lực trận. [Kiếm Tu](../../benchmarks/results/classes/browser/SWORD_CULTIVATOR/2026-12-15T09-11-51-552Z/results.json) · [Pháp Tu](../../benchmarks/results/classes/browser/SPELL_CULTIVATOR/2026-12-15T09-12-09-715Z/results.json) · [Trận Sư](../../benchmarks/results/classes/browser/FORMATION_MASTER/2026-12-15T09-12-27-572Z/results.json)

Các lượt hồi quy dùng WebSocket loopback với PostgreSQL cô lập. Tần suất snapshot tính theo mỗi client. Đỉnh đạn/trận là giá trị lấy mẫu trong lượt chạy. Kiếm Tu chạy thành workload riêng.

| Workload | Thời gian | Tick/s | Snapshot/s | Tick p95 / p99 | Overrun tick / callback | Đỉnh đạn / trận | Lỗi frame / ngắt ngoài dự kiến |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [3 hỗn hợp](../../benchmarks/results/classes/multiplayer/mixed-3-2026-12-15T09-41-26-095Z.json) | 20,011 giây | 60,02 | 19,99 | 0,82 / 0,99 ms | 0 / 0 | 2 / 0 | 0 / 0 |
| [8 hỗn hợp](../../benchmarks/results/classes/multiplayer/mixed-8-2026-12-15T09-42-46-375Z.json) | 25,012 giây | 60,01 | 19,99 | 1,10 / 1,34 ms | 0 / 0 | 3 / 2 | 0 / 0 |
| [64 hỗn hợp](../../benchmarks/results/classes/multiplayer/mixed-64-2026-12-15T09-38-58-892Z.json) | 60,011 giây | 60,01 | 20,00 | 6,62 / 8,04 ms | 0 / 0 | 71 / 21 | 0 / 0 |
| [8 Kiếm Tu](../../benchmarks/results/classes/multiplayer/sword-8-2026-12-15T09-18-21-097Z.json) | 25,012 giây | 60,01 | 19,99 | 1,19 / 1,48 ms | 0 / 0 | 6 / 0 | 0 / 0 |

Một lượt 64 ghi được snapshot có cả trạng thái khởi chiêu và choáng. Bộ giải mã từ chối frame trên 64 socket. Server nay hủy khởi chiêu ngay khi nhận đòn. Test hồi quy xác nhận MP giữ nguyên và snapshot sau đòn hợp lệ. Một lượt 64 gặp `DB_BUSY` khi vào theo cặp, và một lượt bị quãng dừng host làm thiếu thời lượng tải liên tục. Các lượt này được giữ riêng với lượt đạt 76.800 snapshot trong 60,011 giây. [Frame lỗi tái hiện](../../benchmarks/results/classes/multiplayer/mixed-64-2026-12-15T09-37-05-333Z.json) · [Lượt admission](../../benchmarks/results/classes/multiplayer/mixed-64-2026-12-15T09-18-54-229Z.json) · [Lượt host gián đoạn](../../benchmarks/results/classes/multiplayer/mixed-64-2026-12-15T09-29-18-058Z.json)

Ca ba client có một đoạn kiểm chức năng trước cửa sổ đo. Cả ba hệ cùng đánh một đời Linh Thú. Đòn kết liễu trao đúng 45 EXP, loot riêng và một điểm Q002 cho Pháp Tu. Client bên cạnh thấy trận phòng hộ của Trận Sư. Resume giữ hồi chiêu và gỡ trận cũ. Giá trị đỉnh trong bảng lấy trong cửa sổ đo sau đoạn chức năng.

Một lần chạy lại 8 client chỉ thấy một loại hiệu ứng trong cửa sổ đo vì các nhân vật tiến sát quái ngay khi khởi chiêu. Lượt cuối cho hai nhân vật thi triển ở ngoài tầm đánh của quái trước khi tiếp tục workload. [Lượt kiểm chưa đủ hiệu ứng](../../benchmarks/results/classes/multiplayer/mixed-8-2026-12-15T09-41-52-386Z.json)

Phase 3 tiếp tục **CONDITIONALLY ACCEPTED** với các hạng mục 3.7D còn mở. Chi phí và thông số chiến đấu là cấu hình phát triển. Cây kỹ năng, hiệu ứng đồng đội, PvP cho các hệ mới, cân bằng người chơi thật và năng lực production còn ngoài lát cắt này.
