# Phase 2.5C · Snapshot & Bandwidth Optimization

Compact JSON đầy đủ giảm **38,1%** payload snapshot ứng dụng ở PvP 64 client, từ **19,03–19,19 MiB/s** xuống **11,80–11,87 MiB/s**. Tần số server ở hai lượt compact là **59,91–59,93 tick/s** và **19,97–19,98 snapshot/s**. Full tick p95 là **6,72–6,79 ms**. Hai lượt giữ đủ client khỏe và dọn sạch tài nguyên.

## Thiết lập và tiêu chí

Baseline mới chạy trực tiếp checkout Phase 2.5B (`f42ee2a`) khi Git sạch. Typecheck, build và 92/92 kiểm thử đạt trước khi sửa server. Các đối chiếu ngắn dùng loopback trên Windows 10.0.26200, Ryzen 7 7435HS với 16 CPU logic và Node 24.11.1. Tiến trình server và tiến trình tạo tải Node chạy riêng, seed 2025, metrics on, warm-up 2 giây và cooldown 0. PvP chạy 6 giây mỗi lượt và lặp hai lần ở 1/8/16/32/64 client. Idle, movement, PvE, burst và churn chạy một lượt 6 giây ở 64 client. Nhóm slow dùng cửa sổ dài hơn ghi trong lệnh tái lập. UUID, thứ tự join/tick, va chạm và kết quả chiến đấu có thể khác giữa lần chạy. Audit ghép từng frame để loại khác biệt workload giữa các codec.

Tiêu chí đặt trước phép đối chiếu gồm giảm ít nhất 30% throughput snapshot ở PvP 64 client, giữ khoảng 60/20 Hz, full tick p95 dưới 16,67 ms, kiểm tra CPU/RSS/RTT/gap và loại bỏ lỗi tái dựng, mất phiên khỏe hay hàng đợi tăng vô hạn. Số liệu đọc từ JSON, số phân vị lấy riêng mỗi lượt và tuyệt đối không cộng các p95 thành phần. Baseline Phase 2.5A và kết quả Phase 2.5B cũ vẫn nằm ở thư mục lịch sử.

## Cấu trúc ban đầu và audit UTF-8

Snapshot legacy chứa envelope v1, tick/thời gian, mode, roster đầy đủ, dummy, danh sách phi kiếm và tối đa bốn nhóm hiệu ứng. Tọa độ, góc, sequence và timer có thể đổi mỗi snapshot đang di chuyển hoặc chiến đấu. HP và pha chiến đấu thay đổi khi có chuyển trạng thái. UUID player/dummy và max HP thường cố định trong phiên. Owner của mỗi phi kiếm lặp lại UUID trong roster. `lastProcessedSeq` và timestamp phục vụ giao thức và quan sát. Renderer dùng vị trí, Z, góc, HP, cờ dash, phase, reaction, parry, casting và nhịp combo. Tuổi phi kiếm lấy từ `life` để vẽ vệt sáng. Các default hay gặp gồm Z bằng 0, dash false, HP đầy và các nhóm sự kiện vắng mặt.

Bảng là trung bình byte UTF-8 trên 121 frame mỗi kịch bản, lấy từ một client trong workload 64 client. Số làm tròn đến byte. Cột burst đỉnh là frame có nhiều phi kiếm nhất trong trace đó, với 95 kiếm.

| Thành phần | Idle | Movement | PvP | Burst | Burst đỉnh |
| --- | ---: | ---: | ---: | ---: | ---: |
| Loại tin + mode | 15 | 15 | 15 | 15 | 15 |
| Phiên bản | 1 | 1 | 1 | 1 | 1 |
| Tick và timestamp | 16 | 16 | 16 | 16 | 16 |
| UUID player | 2.432 | 2.432 | 2.432 | 2.432 | 2.432 |
| Vị trí player | 1.688 | 2.136 | 2.458 | 2.154 | 2.273 |
| Chuyển động, góc, dash | 768 | 1.878 | 1.867 | 1.565 | 1.851 |
| HP player | 383 | 383 | 328 | 344 | 334 |
| Sequence player | 128 | 169 | 169 | 64 | 64 |
| Pha đánh + biến thể | 0 | 0 | 302 | 0 | 0 |
| Nhịp combo | 0 | 0 | 14 | 0 | 0 |
| Reaction | 1 | 0 | 129 | 71 | 386 |
| Parry | 0 | 0 | 122 | 0 | 0 |
| Casting | 0 | 0 | 10 | 11 | 88 |
| Dữ liệu dummy | 119 | 104 | 109 | 106 | 120 |
| ID phi kiếm | 0 | 0 | 1 | 11 | 285 |
| UUID owner phi kiếm | 0 | 0 | 15 | 142 | 3.610 |
| Vị trí, góc và life phi kiếm | 0 | 0 | 30 | 268 | 6.786 |
| Giá trị các sự kiện | 2 | 1 | 449 | 420 | 13.007 |
| Tên trường và dấu hai chấm | 5.330 | 5.326 | 6.276 | 5.833 | 17.452 |
| Dấu phẩy, ngoặc mảng và object | 791 | 790 | 929 | 870 | 2.840 |
| **Tổng legacy** | **11.672** | **13.251** | **15.670** | **14.323** | **51.560** |

Đếm trùng trong cùng frame cho thấy tên trường lặp chiếm 5.156/5.155/6.012/5.643 B trung bình theo thứ tự idle/movement/PvP/burst. Phần chuỗi giá trị lặp chiếm 397/388/1.106/878 B. Hai dòng thống kê trùng thuộc các nhóm byte đã tính trong bảng. Xét đúng mảng serialized, sự kiện PvP giảm từ trung bình 712 xuống 438 B và sự kiện burst giảm từ 697 xuống 405 B. Mảng phi kiếm burst giảm từ 613 xuống 456 B. Cả frame burst 95 kiếm giảm 51.560 → 32.821 B khi mã hóa lại cùng dữ liệu.

## Codec và đánh giá ứng viên

GameWorld tiếp tục tạo một snapshot canonical mỗi lần phát. GameServer nhóm bốn loại sự kiện bên trong suffix sau tick join, rồi serialize tối đa một lần cho mỗi cặp định dạng/suffix thực sự dùng trong lần phát. Trường hợp tất cả phiên đã join trước các sự kiện chỉ cần một biến thể cho mỗi định dạng. Cache có phạm vi một broadcast và giới hạn bởi số phiên. Full frame kế tiếp có roster và HP tự chứa, từ lần join đầu đến lần nối lại. Codec dùng tuple vị trí cố định và enum dạng số. Cả legacy và compact tái dựng cùng model và dùng chung validator. Kiểm thử WebSocket trộn legacy/compact trong PvP, so toàn bộ frame cùng tick và đối chiếu lọc sự kiện khi join giữa hai sự kiện. [Schema, bảng thứ tự và thương lượng](../NETWORK_PROTOCOL.md#snapshot-compact-phase-25c) · [Luồng encode và decode](../ARCHITECTURE.md#mã-hóa-snapshot-online)

| Trace 64 client | Legacy | Compact | Compact + làm tròn | Compact + owner index | Delta thử nghiệm |
| --- | ---: | ---: | ---: | ---: | ---: |
| Idle | 11.672 | 7.321 | 6.291 | 7.321 | 182 |
| Movement | 13.251 | 8.907 | 6.761 | 8.907 | 7.545 |
| PvE | 19.112 | 12.327 | 8.832 | 11.470 | 7.958 |
| PvP | 15.670 | 9.685 | 7.245 | 9.670 | 6.034 |
| Burst | 14.323 | 9.305 | 7.121 | 9.171 | 1.482 |

Số liệu là byte trung bình. Mỗi dòng compact tái dựng chính xác tất cả frame gốc trong trace. Bản chính thức giữ chính xác số JSON, HP, UUID, sequence, ID sự kiện và tick. Bản thử làm tròn đặt ngân sách 0,005 đơn vị vị trí và 0,00005 radian/giây cho góc/timer. Mẫu vượt biên biểu diễn hợp lệ, kể cả timer làm tròn về 0, giữ số gốc. Sai số cực đại đo được lần lượt khoảng 0,005 đơn vị, 0,000050 radian và 0,0000334 giây, với sai số trung bình PvP tương ứng 0,001846, 0,0000180 và 0,0000285. Compact đã đạt ngưỡng, vì vậy quantization dừng ở audit. Bản làm tròn đã qua validator, chưa kiểm tra trên Canvas.

Owner index dùng thứ tự roster cùng snapshot để ước tính chênh lệch. Mức giảm chỉ 15 B/frame trong PvP, 134 B/frame trong burst và 857 B/frame trong PvE có nhiều kiếm. Bản chính thức giữ UUID gốc. Event có thể tham chiếu đến UUID đã despawn, nên một dictionary dùng chung cho entity và event sẽ có quy tắc vòng đời riêng.

Delta thử nghiệm dùng tick của frame trước, cập nhật theo cột và gửi danh sách tạo/xóa. Phần sự kiện được gửi độc lập mỗi lần. Audit tái dựng chính xác mọi delta và đo chi phí parse, encode và decode trong một tiến trình riêng. PvP có 7.238 bản ghi player đổi, tổng 22.320 trường thay đổi trong 120 khoảng, với 33 kiếm sinh và 23 kiếm mất. Movement đổi 7.680 bản ghi player và 29.603 trường. PvE có 234 kiếm sinh và 184 kiếm mất, còn burst có 169 lần sinh và 166 lần mất. Encode/decode delta PvP p95 khoảng 0,122/0,096 ms. Movement chỉ giảm thêm 15% so với compact và PvP giảm thêm 38% trước chi phí keyframe. Idle và burst có đoạn gần như không đổi giữa các đợt giao tranh, nên delta có lợi hơn. Giữ full frame vì đã đạt mục tiêu và cho join/reconnect tự chứa. Prototype chưa có keyframe, resync, đo mạng hay lịch phát và không nằm trên đường chạy game.

Đấu trường 1280 × 720 cần giữ thông tin về đòn và kiếm đang lao tới. Interest Management phù hợp hơn khi có map lớn, phòng, vùng hoặc quy tắc hiển thị đã thiết kế theo khu vực. Binary là ứng viên tương lai khi cần giảm thêm chi phí parse và có ngân sách chuyển đổi giao thức.

## Đối chiếu WebSocket thật

Mỗi ô ở bảng PvP là khoảng giữa hai lượt. Throughput chỉ tính snapshot UTF-8 server chấp nhận gửi, gồm cả biến thể sự kiện theo phiên. Đơn vị MiB/s dùng 1.048.576 byte.

| Client | Legacy p95 B | Compact p95 B | Legacy MiB/s | Compact MiB/s | Giảm theo trung bình |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 434 | 261 | 0,0083 | 0,0050 | 39,9% |
| 8 | 2.566–2.665 | 1.572–1.610 | 0,335–0,338 | 0,207–0,209 | 38,2% |
| 16 | 4.730–4.874 | 2.925–3.144 | 1,281–1,283 | 0,792–0,796 | 38,0% |
| 32 | 8.881–8.885 | 5.472–5.727 | 4,884–4,902 | 3,026–3,029 | 38,1% |
| 64 | 16.992–17.713 | 10.578–10.597 | 19,032–19,191 | 11,802–11,874 | **38,1%** |

Ở 64 client, throughput bình quân mỗi client là 304,5–307,1 KiB/s legacy và 188,8–190,0 KiB/s compact. Phân vị 50/95/99/max gồm hai lượt legacy `15646/16992/18518/19200` và `15616/17713/20145/20692` B. Hai lượt compact là `9590/10578/11251/11329` và `9667/10597/11890/11918` B.

| Kịch bản 64 client | Snapshot p95 B, legacy → compact | Đỉnh B, legacy → compact | Throughput MiB/s, legacy → compact |
| --- | ---: | ---: | ---: |
| Idle | 11.747 → 7.358 | 11.954 → 7.473 | 14,23 → 8,93 |
| Movement | 13.490 → 9.096 | 13.706 → 9.243 | 16,14 → 10,85 |
| PvE | 33.774 → 22.674 | 36.633 → 25.156 | 23,32 → 14,88 |
| Burst | 17.251 → 10.905 | 52.553 → 33.439 | 17,65 → 11,45 |
| Churn | 32.921 → 23.535 | 35.138 → 24.945 | 23,14 → 14,85 |

| PvP 64 client | Phase 2.5B legacy | Phase 2.5C compact |
| --- | ---: | ---: |
| CPU % một lõi | 19,50–22,88 | 21,33–21,59 |
| RSS / heap tại cuối kỳ, MiB | 75,77–75,98 / 15,17–15,36 | 75,73–76,41 / 13,18–14,58 |
| Event-loop delay p95, ms | 24,46–24,49 | 23,48–23,56 |
| Simulation p95, ms | 0,433–0,527 | 0,452–0,588 |
| Tạo canonical p95, ms | 0,101–0,104 | 0,109–0,120 |
| Encode và serialize p95, ms | 0,162–0,187 | 0,142–0,157 |
| Encode / stringify riêng p95, ms | Chưa tách | 0,031–0,038 / 0,117–0,121 |
| Send loop p95, ms | 7,471–7,618 | 6,631–6,758 |
| Full tick p50/p95/p99/max, ms | 0,254–0,258 / 7,538–7,650 / 8,125–8,278 / 9,165–9,261 | 0,280–0,285 / 6,725–6,795 / 7,401–7,799 / 7,961–8,022 |
| Tick overrun | 0 | 0 |
| Server tick/s và snapshot/s | 59,90–59,91 / 19,97 | 59,91–59,93 / 19,97–19,98 |
| Healthy snapshot/s/client | 20,12 | 20,12–20,13 |
| RTT và jitter p95, ms | 11,97–12,15 / 12,58–15,62 | 7,80–9,77 / 13,05–14,33 |
| Healthy gap lớn nhất, ms | 63,14–64,89 | 60,83–63,47 |
| Load client decode p95, ms | Baseline chưa đo | 0,109–0,116 |

Load client đo chung Buffer → chuỗi, parse JSON, tái dựng và validate. Hai lượt legacy qua server Phase 2.5C đo 0,194–0,200 ms p95. Browser sử dụng cùng decoder, rồi lập hai bảng tìm theo ID để nội suy. Chi phí Canvas và giải nén không nằm trong số đo decode. Các giá trị loop delay phụ thuộc độ phân giải 10 ms của bộ đo. Burst legacy có hai tick vượt ngân sách, max 21,52 ms. Burst compact có 0 trong một lượt ngắn, max 10,39 ms. Các mẫu này chưa đủ để quy nguyên nhân các tick lịch sử cho GC, scheduling hoặc CPU contention.

Hai lượt kiểm soát PvP 64 client dài 20 giây giữ format legacy và cùng load generator. So sánh server Phase 2.5B → Phase 2.5C cho CPU 18,43% → 19,36%, RSS cuối kỳ 76,46 → 77,46 MiB, full tick p95 7,06 → 6,99 ms, RTT p95 12,30 → 10,31 ms và snapshot 19,30 → 19,36 MiB/s. Cả hai lượt có 0 ngắt ngoài kế hoạch và 0 tick overrun.

## WebSocket compression

`permessage-deflate` được bật riêng qua benchmark. Cấu hình thử dùng 8 tác vụ zlib đồng thời, cửa sổ 12 bit, ngưỡng 1.024 B, level 1, memLevel 4 và tắt context takeover ở cả hai phía. `ws` xếp công việc nén bất đồng bộ và theo dõi dữ liệu chờ. Ngân sách tiếp tục cộng kích thước UTF-8 trước nén khi dự tính frame tiếp theo. Byte socket TCP phía client bao gồm payload đã nén nếu có, framing và control. Thiết bị đo không tách số byte PMD từ số byte WebSocket control, header TCP/IP hoặc retransmission.

| PvP 64 client | Snapshot app MiB/s | TCP nhận MiB/s | CPU % | RSS / heap cuối kỳ MiB | Loop p95 ms | Full tick / send p95 ms | RTT / jitter p95 ms | Gap max ms | Queue max B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Legacy tắt nén | 18,93–19,16 | 19,08–19,19 | 27,34–27,57 | 75,97–76,46 / 14,13–16,35 | 22,74–22,79 | 7,31–7,45 / 7,36–7,44 | 10,35–11,18 / 20,08–22,38 | 69,46–71,07 | 0 |
| Compact tắt nén | 11,80–11,87 | 11,90–11,97 | 21,33–21,59 | 75,73–76,41 / 13,18–14,58 | 23,48–23,56 | 6,72–6,79 / 6,63–6,76 | 7,80–9,77 / 13,05–14,33 | 60,83–63,47 | 0 |
| Legacy bật nén | 19,04–19,13 | 6,01–6,24 | 68,74–69,49 | 94,76–105,07 / 11,05–15,57 | 23,38–23,84 | 1,85–1,94 / 1,36–1,39 | 11,96–14,82 / 15,97–21,48 | 69,31–71,02 | 19.321–20.230 |
| Compact bật nén | 11,73–11,81 | 4,80–4,83 | 57,26–59,88 | 103,13–106,50 / 14,69–18,95 | 22,14–23,54 | 1,37–1,42 / 0,97–1,02 | 10,22–12,67 / 21,96–23,14 | 71,31–84,30 | 11.675–12.159 |

Các lượt nén có khoảng 20,00–20,12 snapshot/s/client khỏe và 0 ngắt backlog trong PvP thông thường. Khi bật nén, thời gian callback giảm vì một phần công việc chạy bất đồng bộ sau `socket.send`. CPU và RSS tăng rõ rệt, khoảng nhận cách xa hơn ở một số lượt. Lượt compact bật nén với tám socket dừng đọc ghi tám ngắt backlog, peak queue 62.318 B và 0 ngắt nhóm khỏe. Nhóm khỏe nhận 20,11 snapshot/s/client, RTT p95 9,01 ms, gap max 68,46 ms. CPU đạt 66,00% và RSS cuối kỳ 112,09 MiB. Số đo chưa tách riêng thời gian tác vụ zlib khỏi tổng CPU của tiến trình. Mặc định tiếp tục tắt nén.

## Backpressure, churn và combat event

Chính sách giữ 64 slot, 72 transport và ngưỡng 64 KiB. Server kiểm tra `bufferedAmount + byte UTF-8 + 10` trước khi gửi vào queue có dữ liệu, giữ ngoại lệ một frame trên queue rỗng. Compact dùng chính số byte frame được chọn và không thêm hàng đợi lịch sử. Kết nối khỏe tiếp tục nhận frame đầy đủ khi socket chậm bị ngắt.

| Socket pause liên tục, 64 PvP | Ngắt backlog mỗi lượt, legacy → compact | Queue đỉnh lớn nhất B | RTT p95 khỏe ms | Gap lớn nhất khỏe ms |
| --- | ---: | ---: | ---: | ---: |
| 1 | 1 → 1 | 57.912 → 59.727 | 9,82–10,80 → 8,30–9,34 | 71,22 → 72,04 |
| 8 | 8 → 8 | 57.986 → 58.003 | 9,07–10,00 → 5,71–7,71 | 71,43 → 71,20 |
| 16 | 16 → 16 | 57.076 → 57.523 | 7,29–7,51 → 6,30–6,31 | 66,97 → 67,60 |

Ở sáu lượt compact pause liên tục, nhóm khỏe giữ 19,99–20,09 snapshot/s/client và 0 ngắt ngoài kế hoạch. Lượt tám socket có lịch dừng đọc 4 giây ghi tám ngắt backlog trên cả baseline và compact. Reconnect p95 từ lúc client quan sát close tới welcome là 10,25 → 7,60 ms, peak queue 60.399 → 63.830 B, nhóm khỏe nhận 20,06 → 19,96 snapshot/s/client. Bộ tạo tải có thể gọi resume trước khi nhận được close đã chờ trong TCP, vì vậy counter resume và disconnect có thể cùng tăng. Churn 64 client 6 giây ghi sáu join trong mỗi format, 0 từ chối, p95 reconnect 26,69 → 14,57 ms.

Các cấu hình slow bổ sung từ Phase 2.5B chạy lại với cả hai định dạng.

| Workload | Ngắt backlog, legacy → compact | Queue đỉnh B | RTT p95 nhóm khỏe ms | Gap tối đa nhóm khỏe ms |
| --- | ---: | ---: | ---: | ---: |
| PvP 32, tám pause 150 ms | 0 → 0 | 0 → 0 | 4,01 → 3,24 | 66,83 → 66,48 |
| Burst 64, tám pause 3 giây với reconnect | 8 → 8 | 65.449 → 62.152 | 8,29 → 7,48 | 82,61 → 65,66 |
| Movement 16, bốn pause | 4 → 0 | 62.556 → 23.677 | 1,62 → 1,64 | 63,55 → 63,45 |
| Movement 32, bốn pause | 4 → 4 | 59.948 → 63.334 | 3,92 → 3,16 | 66,52 → 66,04 |
| Movement 64, bốn pause | 4 → 4 | 64.566 → 60.309 | 7,61 → 7,09 | 67,47 → 67,80 |

Lượt pause 150 ms cho cả tám socket resume và giữ phiên cũ. Lượt burst cho cả tám socket join lại với reconnect p95 2,90 → 2,79 ms và 0 từ chối. Lượt movement 16 compact chưa lấp đủ ngân sách trong cửa sổ 5 giây. Tất cả lượt bổ sung có 0 ngắt nhóm khỏe và cleanup đạt.

Mọi hiệu ứng dùng bộ đếm ID chung và chỉ đi tới phiên có tick join nhỏ hơn tick sự kiện. Client sắp theo ID, bỏ trùng và reset feedback khi đổi socket. Khi chạm 128, server bỏ hiệu ứng cũ nhất, tiếp tục gửi HP, trạng thái gục/hồi sinh và thực thể từ world authoritative. `welcome`, `error` và `pong` đi qua luồng tin điều khiển riêng với bộ đệm sự kiện. PvP 64 client tạo 66,43–69,23 sự kiện/s với compact, burst tạo 60,57/s. Hai nhóm đó có 0 overflow trong các cửa sổ chính. Phase 2.5B từng ghi 14 hiệu ứng bị bỏ trong lượt burst có socket pause. Hai lượt chạy lại ghi 0 overflow, với 51,67 sự kiện/s ở legacy và 50,87 ở compact. Trần và chính sách vẫn giữ 128. Bộ kiểm thử PvP chủ động đẩy đầy để xác nhận HP vẫn đúng khi hiệu ứng cũ bị bỏ.

## Soak và trình duyệt

Soak compact đo **300 giây** sau warm-up 10 giây ở 64 client PvE. Churn hai slot mỗi 2 giây, kết hợp tám socket dừng đọc theo lịch. Server ghi 18.002 tick, 6.000 snapshot, 308 lượt join, 8 ngắt backlog và 0 từ chối join. Nhóm khỏe nhận 20,00 snapshot/s/client, RTT p95 9,03 ms, jitter p95 20,78 ms và gap lớn nhất 80,80 ms. Không có client khỏe mất kết nối. Reconnect p95 là 13,90 ms, queue đỉnh 64.448 B. CPU 17,12% một lõi, RSS 74,12–85,94 MiB, heap cuối kỳ 16,49 MiB, loop delay p95 22,53 ms. Throughput snapshot là 15,39 MiB/s. Dọn về 0 với socket, slot, người chơi, kiếm, thao tác và sự kiện. Dummy còn sống theo vòng đời world.

Full tick p50/p95/p99/max là 0,109/6,371/7,022/16,968 ms. Một tick vượt ngân sách ghi fan-out 16,555 ms, 64 slot, payload 12.937 B và queue quan sát bằng 0. Dữ liệu xác định được thành phần chiếm thời gian trong tick đó. Nguyên nhân làm fan-out chậm vẫn chưa xác định. Lượt soak Phase 2.5B cùng kiểu tải là đối chiếu lịch sử. Phase này đo baseline mới ở các cửa sổ ngắn và một lượt soak compact.

Chrome headless 158 chạy ba phiên riêng ở 1000 × 650, 720 × 900 và 900 × 700 trong cùng trận PvP. Hai phiên dùng compact, phiên thứ ba chỉ đề nghị token legacy. Harness đưa player/dummy vào vị trí và HP xác định cho ca chiến đấu. Sau đó điều khiển bằng bàn phím/chuột Chrome và kiểm tra dữ liệu WebSocket, chữ vẽ trên Canvas và ảnh chụp. Đã thấy di chuyển remote, nhảy/dash, ba nhịp combo đất và không, parry giữ HP, phi kiếm đang bay và trúng, HP cùng tick giữa legacy và compact, player gục/hồi sinh, late join và ID mới sau reconnect cả hai định dạng. Một phiên PvE compact xác nhận dummy gục ở 0 HP và hồi sinh 100 HP. Offline đã nhận input nhảy/chém/Tam Kiếm Trận, vẽ Canvas và phi kiếm, với 0 kết nối WebSocket game. Một phiên bổ sung dùng đúng browser mới và kết nối server PvP thực từ archive Phase 2.5B, thương lượng thành công `ggd-pvp-v1` và nhận roster legacy. Kết quả quan sát lưu trong `benchmarks/results/phase25c/browser-verification.json` cùng ảnh PNG.

## Lệnh tái lập

Baseline ban đầu chạy trực tiếp trên checkout sạch `f42ee2a` với các lệnh ma trận chính và bỏ cờ `--format` vì lúc đó tooling chỉ hỗ trợ legacy. Có thể lặp bằng bộ tạo tải mới và server cũ từ archive. Thư mục archive nằm dưới repo để truy cập cùng `node_modules`. Ma trận chính dùng các lệnh sau trên từng bản với `$fmt`, `$out` và `@server` tương ứng.

```powershell
$fmt = 'compact'
$out = 'benchmarks/results/phase25c/after'
$server = @()
# Để tái lập baseline bằng generator mới, dùng các dòng sau thay ba biến trên.
# New-Item -ItemType Directory -Force benchmarks/results/phase25c | Out-Null
# git archive --format=zip --output=benchmarks/results/phase25c/phase25b-source.zip f42ee2a src
# Expand-Archive -LiteralPath benchmarks/results/phase25c/phase25b-source.zip -DestinationPath benchmarks/results/phase25c/baseline-source
# $fmt = 'legacy'
# $out = 'benchmarks/results/phase25c/before'
# $server = @('--server-root', 'benchmarks/results/phase25c/baseline-source')
npm.cmd run benchmark -- --format $fmt @server --clients 1,8,16,32,64 --scenario pvp --warmup 2 --duration 6 --cooldown 0 --repetitions 2 --output "$out/pvp"
npm.cmd run benchmark -- --format $fmt @server --clients 64 --scenario idle,movement,pve,burst,churn --warmup 2 --duration 6 --cooldown 0 --output "$out/other"
foreach ($n in 1,8,16) {
  npm.cmd run benchmark -- --format $fmt @server --clients 64 --scenario slow --traffic pvp --slow-clients $n --warmup 2 --duration 8 --cooldown 0 --repetitions 2 --output "$out/slow-$n"
}
npm.cmd run benchmark -- --format $fmt @server --clients 64 --scenario slow --traffic pvp --slow-clients 8 --slow-start 1 --slow-stagger 0.25 --slow-pause 4 --slow-reconnect --warmup 2 --duration 10 --cooldown 0 --output "$out/slow-recover"
$slow = "benchmarks/results/phase25c/slow-extra/$fmt"
npm.cmd run benchmark -- --format $fmt @server --scenario slow --clients 32 --traffic pvp --slow-clients 8 --slow-pause 0.15 --slow-stagger 0.25 --warmup 2 --duration 7 --cooldown 0 --output "$slow/temporary"
npm.cmd run benchmark -- --format $fmt @server --scenario slow --clients 64 --traffic burst --slow-clients 8 --slow-pause 3 --slow-stagger 0.25 --slow-reconnect --warmup 2 --duration 10 --cooldown 0 --output "$slow/burst"
npm.cmd run benchmark -- --format $fmt @server --scenario slow --clients 16,32,64 --traffic movement --slow-clients 4 --warmup 2 --duration 5 --cooldown 0 --output "$slow/movement"
npm.cmd run benchmark:soak -- --format compact --slow-clients 8 --slow-start 2 --slow-stagger 0.25 --slow-pause 4 --slow-reconnect --output "$out/soak"
foreach ($format in 'legacy','compact') {
  npm.cmd run benchmark -- --format $format --compression on --scenario pvp --clients 64 --warmup 2 --duration 6 --cooldown 0 --repetitions 2 --output "benchmarks/results/phase25c/compression/$format"
}
npm.cmd run benchmark -- --format compact --compression on --scenario slow --traffic pvp --clients 64 --slow-clients 8 --warmup 2 --duration 8 --cooldown 0 --output benchmarks/results/phase25c/compression/slow-8
npm.cmd run benchmark -- --format legacy --scenario pvp --clients 64 --warmup 2 --duration 6 --cooldown 0 --repetitions 2 --output benchmarks/results/phase25c/compression/legacy-off
npm.cmd run benchmark -- --format legacy @server --scenario pvp --clients 64 --warmup 2 --duration 20 --cooldown 0 --output "benchmarks/results/phase25c/legacy-control/$fmt"
npm.cmd run benchmark -- --format legacy --scenario idle,movement,pve,pvp,burst --clients 64 --warmup 2 --duration 6 --cooldown 0 --trace --output benchmarks/results/phase25c/audit-traces
$trace = (Get-ChildItem benchmarks/results/phase25c/audit-traces -Directory | Sort-Object Name | Select-Object -Last 1).FullName
node scripts/benchmark/snapshot-audit.mjs $trace
```

Raw JSON mỗi lượt, CSV và Markdown nằm trong `benchmarks/results/phase25c/`. `before/` là server baseline, `after/` là compact, `compression/` chứa so sánh PMD, `slow-extra/` chứa các cấu hình pause bổ sung, `legacy-control/` chứa đối chiếu khi cả hai server gửi legacy và `audit-traces/` chứa snapshot quan sát và phân tích paired.

## Tệp thay đổi

- Codec mới `src/shared/snapshotCodec.ts`. Cập nhật `src/shared/protocol.ts`, `src/server/GameServer.ts`, `src/server/metrics/ServerMetrics.ts` và `src/client/network/NetworkClient.ts`.
- Công cụ audit mới `scripts/benchmark/snapshot-audit.mjs`. Cập nhật `LoadClient.mjs`, `options.mjs`, `report.mjs`, `run.mjs` và `worker.mjs` trong cùng thư mục.
- Thêm `tests/snapshotCodec.test.ts` và mở rộng `tests/network.test.ts`. Typecheck, build và toàn bộ **97/97** kiểm thử đạt.
- Báo cáo này là tệp mới. Cập nhật `README.md`, `docs/ARCHITECTURE.md`, `docs/NETWORK_PROTOCOL.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`, `docs/ROADMAP.md` và `docs/BENCHMARK_METHODOLOGY.md`.

## Giới hạn và hướng Phase 2.5D

Đo trên loopback, tải và server chia sẻ host. Các cửa sổ 6–10 giây nhằm đối chiếu sớm và chịu sai khác workload giữa các lần chạy. Ma trận 60 giây × 3 lượt của Phase 2.5A, WAN và thử nhiều giờ vẫn chưa chạy trong phase này. Các cảnh trình duyệt là kiểm tra tương tác và hiển thị theo kịch bản. Dữ liệu tick/RTT từ benchmark đến từ WebSocket load client.

Phase 2.5D nên đo riêng từ DOM input đến server nhận và tick áp dụng, rồi từ snapshot nhận đến frame Canvas. Đo phân phối RTT/jitter đối xứng và bất đối xứng, đặc biệt với parry và các đòn có telegraph. Gắn thời gian vào công cụ đo trước khi cân nhắc thay đổi độ trễ nội suy hay giao thức xác nhận thao tác.
