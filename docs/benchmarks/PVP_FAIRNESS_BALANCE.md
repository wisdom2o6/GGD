# Phase 2.5E · PvP Fairness & Combat Balance

Ưu tiên xoay theo tick giảm thiên lệch khi các tick tiếp xúc phân bố đều. Trong fixture lặp cùng parity, bên có ID ưu tiên thắng **40/40**. Qua WebSocket thật, khi đổi ai có uplink thấp hơn, kết quả đấu đồng thời đảo theo uplink. Đây là hai cơ chế khác nhau. Phase này giữ nguyên luật authoritative và timeline hiển thị sản phẩm.

## Baseline và cách đo

Checkout Phase 2.5D `91a61fa` sạch lúc bắt đầu. Typecheck, build và 102/102 test đạt trước khi chỉnh tooling. Đối chiếu trace và `parry.csv` 14.976 trial Phase 2.5D, rồi chạy lại benchmark fairness gốc. Lượt đo mới dùng Windows, Node 24.11.1 và Chrome headless 158. Seed mặc định 2025.

- Fixture xác định gọi `GameWorld.step` ở 60 Hz. Thiết lập XY/Z, HP, cooldown hoặc phase khi kịch bản yêu cầu. Sau setup, tick, lựa chọn mục tiêu, va chạm và phản ứng chạy bằng mã game. Xem từng input schedule và điều kiện trong [balance.mjs](../../scripts/benchmark/balance.mjs).
- Duel kiểm soát qua WebSocket thật dùng hai tải nhỏ, một compact và một legacy. Harness đặt hai vị trí đối xứng, HP 15 rồi gọi hai action cùng lượt event loop, đảo bên join trước và đổi bên đứng trái/phải. UUID server cấp ngẫu nhiên được lưu cùng lượt. Delay và jitter mô phỏng theo FIFO ứng dụng. Cặp 8/32/64 client là tải thông thường và không chỉnh trạng thái thế giới.
- Chrome dùng phím E và chuột qua CDP, kiểm tra frame Canvas và trace server. Dùng mốc server trước/sau khi đọc browser `performance.now()` qua CDP để chặn offset giữa hai clock, chọn cặp trong tám lần đo có bề rộng nhỏ nhất và cộng 0,1 ms làm tròn mỗi mép. Ước lượng này giả định clock trôi ít trong fixture ngắn trên cùng máy. Không dùng hiệu hai timestamp thô khác miền clock.
- Chỉ số thứ tự là bên gây contact đầu, HP và số đòn bị ngắt. Điều kiện cùng tick phải kiểm tra tick thực thi và tick contact. Với lượt lethal 15 HP, first hit cũng là thắng. Chỉ số telegraph tách từ startup server tới send, receipt → decode và receipt → Canvas. Margin nhìn thấy là thời điểm contact trừ mốc cue đã đồng bộ, dương nghĩa là cue xuất hiện trước contact. Margin input receipt lấy trong clock server. Margin activation tính bằng tick. Combo ghi stage thực thi, contact, damage, cửa sổ tính DPS, mất quyền điều khiển và thời gian đến defeat.
- Mỗi chuỗi thứ tự chuẩn có 40 lượt. Duel thật có tám lượt mỗi cấu hình, bốn cho mỗi thứ tự join. Quét parry có tám mẫu theo mỗi điểm, đảo độc lập ID, join và vị trí theo ba bit của index. Đây là lưới có kiểm soát, không phải lấy mẫu người chơi ngẫu nhiên. Wilson 95% cho 21/40 ở seed phase là khoảng 37,5–67,1% nếu xem các phase như mẫu Bernoulli độc lập. Với 8/8 ở duel, khoảng tương ứng 67,6–100% minh họa độ rộng ở cỡ mẫu nhỏ, không phải bằng chứng thống kê cho hạ tầng WAN.

## Quy tắc authoritative hiện tại

| Nhóm | Giá trị và ranh giới |
| --- | --- |
| Combo đất | 15/20/35 HP. Startup 80/90/140 ms, active 80/80/100 ms, recovery 240/260/360 ms |
| Combo trên không | 18/24/45 HP. Startup 70/80/120 ms, active 80/80/100 ms, recovery 200/220/340 ms |
| Điều kiện combo | Cửa sổ nối 450 ms, đệm action 150 ms. Góc/tầm theo stage, chênh Z phải nhỏ hơn 65. Đòn hụt vẫn có thể tiến combo nếu hoàn tất recovery |
| Stagger | 220 ms cho player nhận hit thường. Attacker PvP bị đỡ mất quyền trong trạng thái stagger 850 ms |
| Parry | Active 180 ms, recovery khi hụt 280 ms, cooldown 450 ms từ kích hoạt. Thành công giữ HP, về trạng thái tự do, reset cooldown và đỡ hợp lệ từ mọi hướng |
| Dash | 900 đv/s, 150 ms danh định, cooldown 550 ms. Hướng khóa khi bắt đầu. Đang dash né được melee và bị bỏ qua khi chọn mục tiêu phi kiếm |
| Tam Kiếm Trận | Ba kiếm × 14 HP, tổng danh định 42 HP. Startup/recovery 90/180 ms, cooldown 3,2 s. Kiếm 820 đv/s, tuổi thọ 850 ms. Va chạm quét theo đoạn, bỏ mục tiêu sai Z hoặc đang dash. Parry không chặn hay phản xạ kiếm |
| Defeat | Hồi sinh sau 600 ms tại slot cũ. Tick reset đứng sau giải quyết contact. Từ tick kế tiếp có thể trúng. ID phiên và watermark được giữ, action và trạng thái cũ bị xóa |
| Dummy | Startup 450 ms, active 100 ms, đòn trúng 20 HP. Hệ số 1,5 chỉ áp dụng cho Dummy đang stagger, với làm tròn theo luật đòn |

Nguồn giá trị trong `src/shared/combat.ts`, `src/shared/Player.ts`, `src/shared/config.ts`, `src/shared/Projectile.ts` và `src/server/GameWorld.ts`. Giá trị giây là danh định. Tick bắt đầu cũng cập nhật timer, nên thời điểm contact và tick khôi phục phụ thuộc thứ tự bước.

```mermaid
flowchart LR
    A["Tick · input, di chuyển, dash và parry"] --> B["Danh sách melee active"]
    B --> C["Sắp ID rồi xoay theo tick modulo số cú vung"]
    C --> D["Áp từng tiếp xúc · stagger có thể ngắt đòn sau"]
    D --> E["Dummy"]
    E --> F["Phi kiếm mới nhất trước"]
    F --> G["Respawn đến hạn"]
```

## Thứ tự cùng tick

| Chuỗi lethal | A thắng | B thắng | Không contact |
| --- | ---: | ---: | ---: |
| Parity xen kẽ | 20 | 20 | 0 |
| Phase chẵn cố định | 40 | 0 | 0 |
| Phase lẻ cố định | 0 | 40 | 0 |
| Phase chẵn, đảo ID | 0 | 40 | 0 |
| Phase chẵn, đảo join | 40 | 0 | 0 |
| Phase chẵn, đối xứng vị trí | 40 | 0 | 0 |
| Phase theo seed | 21 | 19 | 0 |
| A đến muộn một tick | 0 | 40 | 0 |
| B đến muộn một tick | 40 | 0 | 0 |
| Xoay theo lượt gặp riêng, mô phỏng | 20 | 20 | 0 |

Fixture dùng 15 HP và hai cú nhịp 1. Ở 100 HP còn một contact, bên nhận còn 85 HP và đòn bị ngắt. Ground và air ở khoảng Z hợp lệ cho cả hai cùng tạo active tại tick tiếp xúc trong fixture, ground thắng theo phase đã chọn. Fixture ba người xoay first contact qua A/B/C khi phase xoay qua ba giá trị, với hai hit và một interruption mỗi lượt. Fixture bốn người có 2–3 hit mỗi lượt và 1–2 đòn bị ngắt. Một tick hỗn hợp ghi theo thứ tự melee player 15 HP, melee Dummy 20 HP, phi kiếm 14 HP. Chrome có bốn lượt cùng tick thực thi và outcome 3–1 ở các parity thực tế.

Ứng viên xoay theo lượt gặp chỉ thay thứ tự fixture hai người và dùng lại chính logic contact. Nó cân 20–20 ở input cố định, đồng thời giữ hủy đòn và lethal tuần tự trong fixture đó. Chưa có định nghĩa encounter an toàn cho ba/bốn người, replay, rời phiên và tái đấu. Thu thập contact trước rồi trade đồng thời sẽ cho phép các cú đã bị stagger hoặc parry vẫn gây tác động, có thể tạo double defeat. Explicit attack priority sẽ thay đổi quan hệ giữa các stage. Giữ cách xoay hiện hành cho Phase 2.5F và theo dõi độ lệch trong giao tranh lặp thực tế.

## Uplink, downlink và telegraph

| Duel qua WebSocket | A/B thắng | Cùng tick nhận | A trừ B ở mốc nhận p50 |
| --- | ---: | ---: | ---: |
| Hai bên loopback | 4/4 | 8/8 | −0,20 ms |
| Hai bên 50/50 ±15 | 3/5 | 5/8 | −0,14 ms |
| A 100/25, B 25/100 ±5 | 0/8 | 0/8 | +78,02 ms |
| Đổi cấu hình hai bên | 8/0 | 0/8 | −79,86 ms |
| A 75/25, B 25/75 ±15 | 0/8 | 0/8 | +47,19 ms |
| Đổi cấu hình hai bên | 8/0 | 0/8 | −47,50 ms |
| A loopback, B 50/50 ±15 | 8/0 | 0/8 | −62,52 ms |
| Đổi cấu hình hai bên | 0/8 | 0/8 | +47,62 ms |

Fixture gửi đòn theo lịch cố định. Hai cấu hình 100/25 và 25/100 có tổng delay bằng nhau, nhưng kết quả first hit đảo theo uplink. Downlink được tách riêng trong phép đo telegraph. Đảo thứ tự join trong cùng điều kiện và kết quả fixture ID độc lập giúp phân biệt cạnh tranh cùng tick với việc đến trước cả tick.

Lặp ba cấu hình với 8/32/64 client tổng, mỗi mức 12 duel. Client nền đứng ngoài vùng đấu, gửi input trung tính ở 30 Hz và nhận snapshot thật. Bên có uplink 25 ms thắng 4/4 ở mỗi chiều đổi bất đối xứng tại cả ba mức tải. Các lượt loopback cho A/B là 4/0, 2/2 và 2/2, với cả 12 lượt cùng tick nhận. Đây là fixture duel có tải mạng nền, tách khỏi benchmark PvP thường.

| Chrome, người đỡ | Thành công | Margin ở receipt | Margin trên Canvas | Input đến server trước contact, p50 |
| --- | ---: | ---: | ---: | ---: |
| PvP G1 loopback, bấm khi thấy Canvas | 0/4 | +42,3 đến +96,8 ms | −66,2 đến −15,3 ms | −69,5 ms |
| PvP G1 100/25, đối thủ 25/100 | 0/4 | +15,0 đến +58,8 ms | −89,2 đến −54,3 ms | −188,7 ms |
| PvP G1 25/100, đối thủ 100/25 | 0/4 | −58,7 đến −31,6 ms | −174,9 đến −134,5 ms | −198,2 ms |
| PvP G1 loopback, script bấm ở receipt | 4/4 | +62,3 đến +83,4 ms | −45,7 đến −32,2 ms | +60,0 ms |
| PvP G1 50/50 ±15, script bấm ở receipt | 0/4 | −17,6 đến +30,0 ms | −158,4 đến −113,6 ms | −54,0 ms |
| PvE Dummy 50/50 ±15, ba offset | 2/3 | +390,7 đến +441,3 ms | +288,6 đến +340,7 ms | +142,8 ms |

Ở Chrome, mỗi dòng có tick startup, active, contact, snapshot chứa startup và defensive activation trong JSON. Ví dụ loopback G1 tick 97 → snapshot 99 → active 101 → contact 102. Startup → send 33,09 ms, parse/dispatch khoảng 0,1 ms và receipt → Canvas 118,3 ms. Hạn phản ứng hiệu dụng còn giảm theo uplink và chờ đến tick đủ điều kiện. Ở Dummy, bấm khoảng 10,7 ms sau Canvas làm parry hết active trước contact và HP còn 80. Bấm ở 107,0 và 213,5 ms giữ HP 100 với input → feedback lần lượt 361,8 và 304,0 ms.

Cue sớm trong phép đo là bấm ở **snapshot đã xác nhận startup**, không vẽ cue trong client sản phẩm. Loopback cải thiện rõ trong bốn lượt, nhưng 50/50 vẫn hụt. Một cue tách timeline cần định nghĩa vòng đời khi startup bị ngắt hoặc không có snapshot startup, và phải tránh phát hai lần khi animation bắt kịp. Hiệu ứng damage/HP/parry vẫn thuộc timeline authoritative. Chưa đủ căn cứ về lợi ích nhất quán và trải nghiệm thị giác để bật sớm.

## Quét parry theo stage

Đã chạy **51.968 trial** gồm Dummy, ba nhịp đất, ba nhịp không, tám cấu hình mạng, hai cue, hai đường gửi và 29 offset bước 25 ms. Attacker airborne bắt đầu ở Z 48 để thử điều kiện chênh Z hợp lệ với defender dưới đất. JSON lưu offset so với startup, contact và cue riêng, HP, activation, cooldown sau parry và attacker stagger. Cột cửa sổ dưới đây là offset nhỏ nhất/lớn nhất có ít nhất một thành công, không giả định mọi mốc giữa chúng đều thắng.

| Mô hình urgent | Cue dùng timeline 100 ms | Cue ngay ở receipt | Bấm tại offset 0, timeline → receipt |
| --- | ---: | ---: | ---: |
| Ground 1 loopback | −200…−25 ms | −100…+75 ms | 0/8 → 8/8 |
| Ground 2 loopback | −175…0 ms | −75…+100 ms | 1/8 → 8/8 |
| Ground 3 loopback | −125…+50 ms | −25…+150 ms | 8/8 → 8/8 |
| Air 1/2 loopback | −200…−25 ms | −100…+75 ms | 0/8 → 8/8 |
| Air 3 loopback | −150…+25 ms | −50…+125 ms | 8/8 → 8/8 |
| Ground 1 50/50 ±15 | −300…−125 ms | −200…−25 ms | 0/8 → 0/8 |
| Ground 3 50/50 ±15 | −225…−50 ms | −125…+50 ms | 0/8 → 8/8 |
| Ground 1 100/25 ±5 | −325…−150 ms | −225…−50 ms | 0/8 → 0/8 |
| Ground 1 25/100 ±5 | −325…−150 ms | −225…−50 ms | 0/8 → 0/8 |
| Dummy 50/50 ±15 | +100…+250 ms | +200…+350 ms | 0/8 → 0/8 |

Ground 3 và Air 3 có cửa sổ phản ứng kỹ thuật trong loopback ở fixture, khác Ground 1 trong kết quả Phase 2.5D. Đường gửi periodic Ground 1 loopback dừng ở −50 ms trên timeline và +50 ms ở receipt. Ở cùng fixture, urgent còn một thành công ở −25/+75 ms. Thời điểm bấm quá sớm có thể làm timer hết trước contact. Tỷ lệ từ script không đo phản xạ của con người.

```mermaid
xychart-beta
    title "Ground 1 loopback · Parry trên 8 trial"
    x-axis "Offset so với cue, ms" [-200, -150, -100, -50, 0, 25, 50, 75, 100]
    y-axis "Số thành công" 0 --> 8
    line [7, 8, 8, 8, 0, 0, 0, 0, 0]
    line [0, 0, 7, 8, 8, 8, 8, 1, 0]
```

Đường đầu dùng timeline 100 ms, đường sau dùng receipt. Cả hai dùng urgent.

## Combo, stagger, Dash và phi kiếm

| Fixture | Quan sát |
| --- | --- |
| Nối combo đất, đối thủ đứng yên 60–130 đơn vị | 3/3 nhịp trúng, 70 HP trong 1.500 ms từ thực thi đầu đến hết recovery, 46,67 HP/s ở khoảng đo. Khoảng 130 cho nhịp đầu chạm muộn hơn do lunge |
| Nối combo trên không, Z ban đầu 80, đối thủ đứng yên 60–130 | Cả 3 stage có thể thực thi nhưng chỉ nhịp đầu trúng, 18 HP trong khoảng 1.383 ms. Sau nhịp đầu, cú sustain nâng attacker trong khi defender hạ độ cao, và chênh Z chặn contact |
| Stagger đơn | Từ contact tới tick đầu MOVE/ATTACK/DASH/PARRY là 15 tick (250 ms) với hit thường, 52 tick (866,7 ms) với parry attacker. Lịch thử gửi lại đều mỗi ba tick |
| Ba attacker đánh một defender | Không thủ, gục trong 75–94 tick theo chu kỳ fixture, stagger liền dài nhất 333–433 ms. Ở spacing tám tick, script đỡ 6 lần trong 125 tick, còn đủ 100 HP. Ở năm và 12 tick, kết quả kém hơn |
| Parry rồi tiếp tục | Đỡ thành công ở tick 1, cooldown 0. Đỡ attacker khác ở tick 2 trong fixture nối contact. Nhánh phản công bắt đầu tick 2, trúng 15 HP ở tick 7. Nhánh Dash bắt đầu tick 2 |
| Dash khi contact và tick hết Dash | Còn dash thì né melee, vừa hết ở tick chạm thì mất 15 HP. Với ba kiếm, Dash tránh đủ 42 HP cho B nhưng C phía sau nhận 42 HP |
| Kiếm trước parry hoặc mục tiêu cao | Parry nhận đủ 42 HP trong fixture ba đường đạn. Ở Z 80, kiếm bỏ qua B và đi tiếp. Melee trước kiếm cùng tick có thể cộng 15 + 42 = 57 HP nếu đủ điều kiện |
| Dash tại biên | Hướng vẫn +X sau input đảo hướng, vị trí kẹp X=1258. ATTACK được đệm, thực thi tick 11 và trúng 15 HP |
| Hai volley theo cooldown | Cast ở tick 1 và 195, mỗi lần tạo ba ID khác nhau và một kiếm giữa trúng trong fixture. Yêu cầu tick 61 hết hạn trước hồi chiêu. Không có volley thứ hai trong cửa sổ cooldown |

Quét chuỗi có 54 ca với khoảng cách 60/100/130, ba lịch phòng thủ và 0/3/6 tick chờ gửi. DPS ở bảng chỉ tính thời đoạn kết thúc chuỗi. Hold target, stagger, vertical eligibility và việc đệm action quyết định khác biệt damage thực tế. Một combo đất hoàn chỉnh vẫn có khoảng nghỉ giữa các contact dài hơn stagger đơn. Cú đánh nhiều người có thể nối stagger và gục nhanh. Bộ fixture cho thấy cả thoát được lẫn thất bại khi đổi lịch, chưa xác định một vòng khóa vô hạn được bảo đảm. Những ca 87 HP danh định và 42 HP volley là tổng nếu đủ hit, không phải mặc định mỗi lần bấm.

## Defeat và spawn

Hai player có thể gục và hồi sinh ở cùng tick. Fixture spawn dày tìm slot thứ chín cách slot đầu 28,8 đơn vị theo Y, nhỏ hơn hai bán kính player, dù tâm spawn vẫn khác nhau và player có thể đi xuyên nhau. Lượt reset có 100 HP ở cuối tick 37 sau defeat tick 1. Đạn cắt spawn gây 14 HP sớm nhất tick 38 trong nhánh đứng yên. Dash mới được thực thi ngay tick 38 né đạn. Dash gửi trong lúc gục bị loại. Phi kiếm của đời trước còn đủ thời hạn và trong biên giữ ba ID qua lần hồi sinh trong fixture riêng.

Ở phép chase 12 giây, bot đứng yên gục năm lần, khoảng sống sau spawn 1.683–2.067 ms cho bốn vòng đầy đủ, tổng 500 HP sát thương. Bot gửi Dash và đi ra xa theo lịch fixture gục 0 lần. Kết quả chứng minh spawn dễ bị ép trong một kịch bản cụ thể và có đường thoát trong cùng setup. Chưa đủ căn cứ thử mặc định miễn nhiễm hoặc đổi slot. Các lựa chọn cần duyệt nếu nghiên cứu tiếp gồm chọn điểm spawn ít đối thủ hơn, cửa sổ bảo vệ ngắn, hoặc thay đổi thời lượng stagger 850 ms. Chưa đề xuất giá trị mới để áp dụng.

## Lag compensation và lựa chọn sản phẩm

Giữ thời gian nhận server trong mọi lượt sản phẩm. Cue từ dữ liệu authoritative đáng để đo tiếp vì nó giảm trễ nhận biết mà giữ contact và HP. Bù phòng thủ có giới hạn sẽ cần mốc nhận, lịch sử position/Z/biên hitbox, phase, cooldown và dấu vòng đời. Tính bất định clock và bất đối xứng, cắt cửa sổ theo ngân sách server, giới hạn theo một action hợp lệ, và kiểm tra ưu thế khi trì hoãn có chủ ý. Chọn tách thử trong mô phỏng để đo tradeoff cho hai phía và cả trường hợp contact đã commit. HP hoặc combat event đã phát tiếp tục có hiệu lực. Chưa chạy thử rewind và chưa giảm bất kỳ duration sản phẩm nào.

## Hiệu năng, tương thích và kiểm tra

Lượt PvP thông thường 8/32/64 giữ gần 60/20 Hz và full tick p95 thấp hơn 16,67 ms. Không có thay đổi trong `src/`. Giới hạn socket, message và trace tùy chọn giữ theo Phase 2.5D.

| PvP compact 64 client | Baseline 10 giây | Kiểm lại 10 giây | Hai lượt 20 giây |
| --- | ---: | ---: | ---: |
| Server tick/s và snapshot/s | 59,93 / 19,98 | 59,95 / 19,98 | 59,98–60,03 / 19,99–20,04 |
| Full tick p95/p99/max, ms | 6,38 / 6,95 / 7,54 | 6,87 / 7,54 / 9,05 | 6,55–6,58 / 7,25–7,32 / 8,35–8,62 |
| CPU, % một lõi | 4,68 | 19,05 | 10,86–11,95 |
| RSS / heap cuối kỳ, MiB | 75,98 / 16,01 | 75,73 / 15,08 | 76,43–77,16 / 14,79–16,40 |
| Event loop delay p95, ms | 21,86 | 22,17 | 22,02–22,07 |
| Payload snapshot, MiB/s | 11,84 | 11,84 | 11,90–11,96 |
| RTT p95, ms | 8,68 | 8,22 | 8,19–9,32 |

CPU dao động giữa các lượt cùng runtime. Các cửa sổ này không đủ để gán nguyên nhân. Slow receiver tám socket ngắt đúng tám cả hai lượt. Peak queue là 57.610 → 58.544 B, gap khỏe 71,96 → 70,98 ms và cleanup đạt. Các chỉ số RTT, jitter và gap trong tám profile FIFO nằm trong JSON/CSV của `network/`.

| 8 client | RTT p95 | Jitter snapshot p95 | Gap snapshot max |
| --- | ---: | ---: | ---: |
| 0/0 ±0 | 1,23 ms | 16,94 ms | 64,07 ms |
| 25/25 ±5 | 63,56 ms | 17,12 ms | 76,21 ms |
| 50/50 ±15 | 141,06 ms | 46,92 ms | 95,66 ms |
| 100/100 ±15 | 247,66 ms | 59,05 ms | 95,00 ms |
| 100/25 ±5 | 142,58 ms | 16,86 ms | 76,01 ms |
| 25/100 ±5 | 142,22 ms | 17,38 ms | 64,78 ms |
| 75/25 ±15 | 142,99 ms | 47,82 ms | 95,18 ms |
| 25/75 ±30 | 155,86 ms | 79,88 ms | 124,02 ms |

Chrome headless 1000 × 650, 720 × 900 và 900 × 700 chạy legacy/compact trong cùng trận. Đã thấy telegraph, combo đất/không, đòn đồng thời, parry, dash, kiếm, hit reaction, HP, hồi sinh, reconnect và offline. Browser mới cũng join server Phase 2.5B qua legacy. Fixture Chrome đặt vị trí/HP để tái lập. Không có người chơi thật, phép đo WAN, màn hình vật lý hay input-to-photon.

Baseline 102/102 test. Typecheck, build và **107/107 test** đạt sau thay đổi. Năm test mới kiểm tra replay thứ tự, vai trò parity/ID/join, margin cue và uplink, combo/Z/Dash và ranh giới respawn. Các khác biệt thứ tự và cửa sổ phản ứng ghi ở trên là hành vi của luật hiện tại. Chưa phát hiện lỗi correctness sản phẩm mới trong các fixture này.

## Lệnh tái lập

```powershell
$out = 'benchmarks/results/phase25e'
npm.cmd run benchmark:fairness
npm.cmd run benchmark:balance -- --trials 40 --seed 2025 --output "$out/balance"
npm.cmd run benchmark:parry -- --phase25e --trials 8 --seed 2025 --output "$out/parry"
node scripts/benchmark/duel-network.mjs --trials 4 --seed 2025 --output "$out/duel"
foreach ($n in 8,32,64) { node scripts/benchmark/duel-network.mjs --clients $n --trials 2 --output "$out/duel-$n" }
npm.cmd run benchmark:responsiveness -- --cue-only --live-parry --simultaneous --trials 4 --output "$out/browser-loopback"
npm.cmd run benchmark:responsiveness -- --cue-only --live-parry --cue-source receipt --trials 4 --up 50 --down 50 --jitter 15 --output "$out/browser-early-50"
npm.cmd run benchmark:responsiveness -- --cue-only --live-parry --trials 4 --up 100 --down 25 --attacker-up 25 --attacker-down 100 --jitter 5 --output "$out/browser-up-heavy"
npm.cmd run benchmark:responsiveness -- --cue-only --live-parry --up 50 --down 50 --jitter 15 --mode PVE --output "$out/browser-dummy"
npm.cmd run benchmark -- --format compact --clients 8,32,64 --scenario pvp --warmup 2 --duration 10 --cooldown 0 --output "$out/baseline/load"
npm.cmd run benchmark -- --format compact --clients 64 --scenario pvp --warmup 2 --duration 20 --cooldown 0 --repetitions 2 --output "$out/recheck/load-20"
npm.cmd run benchmark -- --format compact --clients 64 --scenario slow --traffic pvp --slow-clients 8 --warmup 2 --duration 8 --cooldown 0 --output "$out/recheck/slow"
```

Đổi cặp hướng và jitter trong lệnh ordinary PvP để chạy lần lượt 0/0 ±0, 25/25 ±5, 50/50 ±15, 100/100 ±15, 100/25 ±5, 25/100 ±5, 75/25 ±15 và 25/75 ±30 ở tám client, warm-up một giây, đo năm giây. Đổi hướng actor và đối thủ để lặp Chrome downlink-heavy. Để lặp ứng viên receipt loopback bỏ các cờ delay của lệnh `browser-early-50`. Các kết quả raw lưu riêng trong `benchmarks/results/phase25e/`. Browser regression có JSON, script local và ảnh PNG.

Tệp mới gồm `scripts/benchmark/balance.mjs`, `scripts/benchmark/duel-network.mjs`, `tests/fairness.test.mjs` và báo cáo này. Đã mở rộng `scripts/benchmark/parry-latency.mjs`, `scripts/benchmark/responsiveness.mjs`, `package.json`, README và các tài liệu kiến trúc, giao thức, quyết định, tiến độ, lộ trình và phương pháp.

## Phase 2.5F

Chạy ma trận 60 giây × 3 và soak dài, kèm churn, slow receivers, delay hai chiều không đều và test 64 client. Đặt ngưỡng chấp nhận cho tick overrun, gap p99/max, queue, lỗi client khỏe, cleanup và payload. Bổ sung lượt giao tranh thực có người chơi, ghi tỷ lệ đòn cùng tick theo ID/parity, cơ hội phản ứng ở từng stage, tỷ lệ thoát spawn và trận có nhiều attacker. Giữ kịch bản race lethal và model cue tách biệt với gameplay. WAN, thời gian nhiều giờ và cân bằng theo phản xạ người thật vẫn là phần chưa xác minh.
