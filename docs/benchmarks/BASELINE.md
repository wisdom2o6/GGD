# Baseline WebSocket GGD · Phase 2.5A

Đo ngày 03–04/12/2026 theo giờ Việt Nam trên Windows 11 Home build 26200, AMD Ryzen 7 7435HS, 16 CPU logic khả dụng, 15,69 GiB RAM, Node.js 24.11.1. Git HEAD là `cba3bbe3432a0067019daa3ce825a798d71537b2` với thay đổi Phase 2.5A trong working tree. Seed 2025, server và load generator là hai tiến trình trên cùng host, WebSocket qua loopback, không vẽ Canvas. Số liệu này mô tả cấu hình đã chạy. Snapshot tổng hợp 62.839 byte và simulation p95 2,88 ms của Phase 2.4B là số liệu lịch sử.

## Phạm vi

| Nhóm | Client | Warm-up / đo | Số lượt cho mỗi cấu hình |
| --- | --- | --- | --- |
| Smoke · cả bảy kịch bản | 8 | 1 / 3 giây | 1 |
| Movement và PvP | 1, 8, 16, 32, 64 | 2 / 6 giây | 1 |
| Idle, PvE, burst và churn | 64 | 2 / 10 giây | 1 |
| Slow với một socket dừng đọc | 64 | 2 / 30 giây | 1 |
| Bổ sung idle, PvE, burst, churn và slow | 1, 16, 32 | 1 / 3 giây | 1 |
| Overhead · movement | 64 | 2 / 8 giây | 3 bật, 3 tắt |
| PvP có delay tầng ứng dụng ±5 ms jitter | 8 | 2 / 6 giây | 1 cho mỗi mức 25, 50, 100 ms |
| Soak · churn | 64 | 10 / 300 giây | 1 trước và 1 sau khi thêm retry phía generator |

48 lượt trong bảng phủ đủ 35 tổ hợp kịch bản × số client, gồm các phép đo lặp và hai lượt soak. Nhóm bổ sung có tick 59,82–60,17 Hz, snapshot 19,89–20,24 Hz, full tick p95 tối đa 3,303 ms và 0 overrun. Mọi lượt nhóm bổ sung dọn sạch phiên, không có mất kết nối ngoài dự kiến. Lượt slow một client nhận 0 snapshot trong cửa sổ đo vì nó là socket duy nhất và đã dừng đọc.

## Tick, CPU và RAM

CPU là phần trăm của một lõi logic, RSS lấy cuối cửa sổ. Các lượt ngắn có CPU dao động mạnh. Một số mẫu `process.cpuUsage()` có cả delta user và system bằng 0 dù tick vẫn chạy, nên không diễn giải số 0 là CPU nhàn rỗi hoặc dùng các lượt này để xếp hạng CPU theo số client.

| Kịch bản | Client | Tick Hz | Snapshot Hz | CPU % | RSS MiB | Tick p50 ms | Tick p95 ms | Tick p99 ms | Overrun |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Movement | 1 | 59.87 | 19.96 | 1.05 | 68.70 | 0.043 | 0.342 | 0.534 | 0 |
| Movement | 8 | 60.06 | 19.97 | 4.94 | 69.75 | 0.039 | 0.750 | 0.938 | 0 |
| Movement | 16 | 60.11 | 19.98 | 11.19 | 70.20 | 0.055 | 1.280 | 1.769 | 0 |
| Movement | 32 | 60.05 | 19.96 | 0.00 | 73.68 | 0.059 | 2.117 | 2.557 | 0 |
| Movement | 64 | 59.98 | 19.99 | 3.65 | 74.53 | 0.082 | 4.185 | 4.931 | 0 |
| PvP | 1 | 60.08 | 19.97 | 5.19 | 69.36 | 0.031 | 0.331 | 0.440 | 0 |
| PvP | 8 | 59.91 | 19.97 | 3.40 | 69.86 | 0.089 | 0.857 | 1.123 | 0 |
| PvP | 16 | 60.02 | 19.95 | 1.03 | 70.63 | 0.113 | 1.302 | 1.521 | 0 |
| PvP | 32 | 60.11 | 19.98 | 9.63 | 74.44 | 0.158 | 2.475 | 3.121 | 0 |
| PvP | 64 | 59.91 | 19.97 | 4.94 | 76.02 | 0.222 | 5.066 | 6.101 | 0 |
| Idle | 64 | 59.98 | 19.99 | 11.26 | 74.18 | 0.041 | 4.094 | 4.783 | 0 |
| PvE | 64 | 60.03 | 20.08 | 23.25 | 75.32 | 0.123 | 5.287 | 6.235 | 0 |
| Burst | 64 | 59.93 | 19.98 | 11.24 | 76.43 | 0.113 | 4.448 | 5.507 | 0 |
| Churn | 64 | 59.97 | 19.99 | 5.47 | 75.95 | 0.135 | 5.189 | 6.158 | 0 |
| Slow | 64 | 60.01 | 19.99 | 11.46 | 75.61 | 0.074 | 4.593 | 6.318 | 0 |

Ở PvP 64 client, simulation p95 là 0,372 ms, scheduling delay p95 15,172 ms và event loop delay p95 20,709 ms với monitor độ phân giải 10 ms. ELU là 13,67%. Heap cuối là 14,91 MiB sử dụng trong 21,88 MiB cấp phát. Hai lượt movement/PvP 64 client không cần bước bù. Burst, PvE, churn và slow lần lượt có 2, 6, 4 và 9 bước bù. Các lượt trong bảng có 0 ms bỏ vì trần catch-up.

## Snapshot và payload WebSocket

Tx/Rx chỉ là payload ứng dụng ghi nhận tại server. Ví dụ 19,03 MiB/s là tổng Tx tới 64 socket trong lượt PvP. Chi phí I/O nhân theo số người nhận vì mỗi người nhận snapshot đầy đủ.

| Kịch bản | Client | Snapshot p95 byte | Serialization p95 ms | Fan-out p95 ms | Tx KiB/s | Rx KiB/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Movement | 1 | 468 | 0.030 | 0.268 | 9.6 | 3.4 |
| Movement | 8 | 1.904 | 0.039 | 0.698 | 294.8 | 25.2 |
| Movement | 16 | 3.646 | 0.050 | 1.265 | 1.099,0 | 50.5 |
| Movement | 32 | 6.906 | 0.070 | 2.248 | 4.216,7 | 101.7 |
| Movement | 64 | 13.493 | 0.118 | 4.247 | 16.560,3 | 205.1 |
| PvP | 1 | 434 | 0.027 | 0.275 | 9.0 | 0.3 |
| PvP | 8 | 2.616 | 0.044 | 0.744 | 350.6 | 18.3 |
| PvP | 16 | 4.666 | 0.055 | 1.178 | 1.291,4 | 39.5 |
| PvP | 32 | 9.073 | 0.089 | 2.513 | 5.025,3 | 77.1 |
| PvP | 64 | 16.866 | 0.139 | 5.432 | 19.486,7 | 154.6 |
| Idle | 64 | 11.747 | 0.103 | 4.295 | 14.592,5 | 2.3 |
| PvE | 64 | 34.130 | 0.210 | 5.313 | 24.479,4 | 160.2 |
| Burst | 64 | 18.124 | 0.130 | 4.860 | 17.926,9 | 4.8 |
| Churn | 64 | 33.206 | 0.211 | 5.364 | 24.268,6 | 151.9 |
| Slow | 64 ban đầu | 13.280 | 0.126 | 5.678 | 16.229,0 | 204.2 |

```mermaid
xychart-beta
    title "PvP loopback · payload Tx theo số client"
    x-axis "Client" [1, 8, 16, 32, 64]
    y-axis "Tx (MiB/s)" 0 --> 20
    bar [0.009, 0.342, 1.261, 4.908, 19.030]
```

PvP 64 client có snapshot trung bình 15.611 byte, đỉnh 19.138 byte và thời gian tạo p95 0,078 ms. Trong 6 giây server ghi 212 melee hit, 34 parry, 135 projectile hit, 38 lần gục và 33 lần hồi sinh. Burst phóng hợp lệ tới 192 kiếm hoạt động, snapshot lớn nhất 52.292 byte và bước cập nhật projectile p95 0,349 ms. PvE 64 đã gửi cả năm loại thao tác trong workload, tạo 62 melee hit và 23 projectile hit, với 0 xác nhận parry trong lượt đó. Đây là số liệu combat trong cửa sổ đo, kèm cooldown và mọi luật mô phỏng hiện hành.

## RTT, backpressure và cleanup

| PvP 8 client | RTT min ms | RTT p50 ms | RTT p95 ms | RTT p99 ms | RTT max ms | Jitter snapshot p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Loopback | 0.17 | 0.37 | 1.01 | 1.72 | 1.72 | 17.09 |
| Delay 25 ms mỗi chiều ±5 | 60.59 | 62.61 | 64.39 | 75.98 | 75.98 | 17.11 |
| Delay 50 ms mỗi chiều ±5 | 108.06 | 124.37 | 126.83 | 127.01 | 127.01 | 31.60 |
| Delay 100 ms mỗi chiều ±5 | 215.06 | 218.92 | 221.04 | 221.26 | 221.26 | 16.66 |

Cửa sổ server và client bắt đầu/kết thúc qua IPC, nên số receipt ở rìa có thể lệch một snapshot so với số send. Với 64 player movement, RTT p95 là 5,03 ms và jitter 17,54 ms. Trong slow, queue được lấy mẫu 25.866 byte ở khoảng giây 1,02. Đỉnh quan sát trước/sau gửi là 77.703 byte. Mẫu ở giây 2,02 còn 63 phiên và queue 0. Lượt này ghi một ngắt vì backlog và 6 callback gửi lỗi. Các client thường vẫn nhận snapshot trung bình mỗi 49,99 ms, RTT p95 5,90 ms và jitter p95 18,48 ms. Ngưỡng ngắt vẫn là 64 KiB trước lần gửi tiếp theo. Vì kiểm tra trước gửi, một payload được chấp nhận có thể đưa queue vượt ngưỡng trước khi lần gửi sau ngắt socket.

Churn 10 giây ghi 10 join thay thế và 10 lần đóng, với 0 bị từ chối. Trước dọn dẹp, lượt đó còn 15 phi kiếm và 4 action chờ. Các phiên benchmark dọn sạch player, socket, phi kiếm, action chờ và phản hồi tạm. Kiểm thử shutdown bổ sung xác nhận promise `close()` chờ xử lý các sự kiện close của socket, kể cả khi HTTP server đã báo đóng.

### Soak churn 64 client

Lượt 300 giây ban đầu ghi 300 lần kết nối trong cửa sổ và 298 lần join thành công. Hai lần trả `SERVER_FULL` trước welcome khiến generator ghi bốn mục lỗi vì ghi cả phản hồi và lần đóng tương ứng. Hai lần này phù hợp với khoảng đua giữa client thấy socket đã đóng và máy chủ xử lý sự kiện close, trước khi slot sẵn sàng cho phiên mới. Generator ban đầu để slot thiếu client tới lượt churn tiếp theo của slot đó. Roster từng giữ 63 trong khoảng một phút. Tất cả socket và trạng thái gắn với phiên về 0 khi dọn dẹp. Không có ngắt vì backlog hoặc heartbeat trong lượt này.

Ở lượt đầu, CPU server là 17,09% một lõi và CPU generator là 33,58%. RSS server nằm trong 72,35–85,14 MiB, từ 74,51 lên 78,97 MiB. Trung bình 60 mẫu đầu so với 60 mẫu cuối là 80,64 và 79,27 MiB. Heap dùng nằm trong 12,31–21,28 MiB và kết thúc ở 14,16 MiB. Các số liệu chưa đủ để kết luận ổn định nhiều giờ.

Server thực hiện 18.000 tick và 6.000 snapshot, đạt khoảng 60/20 Hz. Full tick p50/p95/p99 là 0,108 / 7,341 / 7,958 ms trên các mẫu giữ lại. Có một overrun với cực đại 84,83 ms, 491 bước bù và 2,45 ms bị loại do trần catch-up. Fan-out đạt đỉnh 84,36 ms. Phép đo chưa tách được nguyên nhân của đỉnh này. Tx trung bình 23,61 MiB/s payload và RTT p95 12,01 ms.

Generator sau đó tách lỗi join khỏi mất socket đã vào game và bổ sung retry chỉ cho `SERVER_FULL`, với ba khoảng chờ 25, 50 và 100 ms. Server vẫn ghi nhận mọi lần từ chối. Mục đích là giữ mức tải dự kiến trong từng lần đo, đồng thời để khoảng đua hiện trong dữ liệu. Quy tắc giữ chỗ của game server vẫn như cũ.

Lượt sau retry chạy thêm 300 giây với cùng cấu hình. Server ghi 303 lần kết nối, 300 join, 3 từ chối và 3 lần retry ở generator. Các mẫu roster khoảng mỗi giây đều ghi 64 phiên và không có mất kết nối ngoài kế hoạch sau khi join. Lượt này kết thúc với cleanup đạt, session, player, projectile, action chờ và event đều bằng 0. Kiểm tra tiến trình sau đó không còn worker hay generator benchmark.

| Kết quả soak | Trước retry | Sau retry |
| --- | ---: | ---: |
| CPU server (% một lõi) | 17,09 | 19,17 |
| RSS server min / đỉnh / cuối (MiB) | 72,35 / 85,14 / 78,97 | 71,27 / 83,61 / 73,71 |
| Heap dùng min / đỉnh / cuối (MiB) | 12,31 / 21,28 / 14,16 | 12,29 / 20,06 / 14,05 |
| Tick / snapshot Hz | 60,00 / 20,00 | 60,00 / 20,00 |
| Full tick p50 / p95 / p99 (ms) | 0,108 / 7,341 / 7,958 | 0,108 / 7,468 / 8,153 |
| Overrun / full tick max (ms) | 1 / 84,83 | 0 / 12,27 |
| Catch-up / thời gian bỏ vì trần (ms) | 491 / 2,45 | 530 / 0 |
| Snapshot p95 / max (byte) | 24.841 / 33.574 | 25.156 / 36.300 |
| Serialization / fan-out p95 (ms) | 0,193 / 7,593 | 0,196 / 7,663 |
| Tx (MiB/s) / Rx (KiB/s) | 23,61 / 161,77 | 23,99 / 161,46 |
| RTT / jitter p95 (ms) | 12,01 / 20,10 | 12,21 / 20,85 |
| Đỉnh bufferedAmount (byte) | 0 | 0 |

RSS và heap dao động trong cả hai cửa sổ 5 phút. Không chạy GC cưỡng bức. Percentile full tick của mỗi lượt dùng 8.192 mẫu gần nhất. Các đỉnh, overrun và tổng số tick tính trên toàn bộ cửa sổ.

## Chi phí instrumentation

| Lần | CPU bật % | CPU tắt % | RSS bật MiB | RSS tắt MiB | RTT p95 bật/tắt ms |
| --- | ---: | ---: | ---: | ---: | --- |
| 1 | 14.44 | 23.40 | 74.10 | 73.27 | 8.77 / 9.21 |
| 2 | 23.18 | 16.81 | 74.25 | 73.77 | 7.06 / 5.17 |
| 3 | 24.40 | 13.45 | 74.89 | 73.47 | 4.78 / 6.05 |

Trung vị CPU bật/tắt là 23,18% / 16,81%. Chênh cặp từ −8,97 đến +10,95 điểm phần trăm. RSS cuối trung vị tăng khoảng 0,77 MiB. Sáu lượt đều xấp xỉ 60 Hz. Chênh CPU đổi dấu và biến động lớn, nên bộ mẫu ngắn này chưa tách được chi phí CPU của hook khỏi điều kiện host.

## PvP fairness

`npm run benchmark:fairness` chạy fixture mô phỏng riêng, định vị hai hoặc ba player và thay thứ tự vào thế giới, stable ID, tick khởi điểm và tick nhận input. Khi hai đòn thường tiếp xúc ở tick 6, A gây 15 HP trước và gián đoạn B. Khi hai người chỉ còn 15 HP, B gục và A giữ 15 HP. Parry đến tick 6 giữ B ở 100 HP và gián đoạn A. Parry sớm hết active, hoặc đến muộn, đều để B ở 85 HP. Khi A và C cùng đánh B, B đỡ A rồi nhận 15 HP từ C cùng tick.

| Cohort, mỗi hàng 40 trận | A trúng trước | B trúng trước |
| --- | ---: | ---: |
| Chẵn/lẻ luân phiên | 20 | 20 |
| Chẵn/lẻ luân phiên, đảo thứ tự join | 20 | 20 |
| Một parity cố định | 40 | 0 |
| Cùng parity cố định, đảo thứ tự join | 40 | 0 |
| Cùng parity cố định, đổi ID hai vai | 0 | 40 |
| A nhận input trễ 2, 3 hoặc 6 tick | 0 | 40 mỗi mức |
| B nhận input trễ 2, 3 hoặc 6 tick | 40 mỗi mức | 0 |

Mức yêu cầu 25 ms được lượng tử hóa lên 2 tick, tương đương 33,33 ms. Hai mức còn lại là 50 và 100 ms. Thứ tự join không đổi kết quả fixture. Tick cố định ưu tiên một ID và sai lệch input có thể thắng trước khi cơ chế xoay tham gia. Đây là hiện tượng cần kiểm tra dưới phân bố tick và độ trễ thực tế ở Phase 2.5E.

## Kết luận và tái lập

Fan-out WebSocket là phần chiếm nhiều thời gian nhất trong đường snapshot đã đo. Ở PvP 64 client, fan-out p95 là 5,432 ms trong khi serialization p95 là 0,139 ms. Ưu tiên Phase 2.5B là đo thời gian queue vượt ngưỡng, nguyên nhân lỗi gửi và trải nghiệm client khỏe khi nhiều socket đọc chậm hoặc kết nối lại. Phase 2.5C dùng payload Tx làm baseline để đánh giá giảm kích thước snapshot. Giữ đo RTT/jitter và ưu tiên PvP ở các phase được nêu trong lộ trình.

Các lượt trên chạy loopback. Chưa dùng WAN, client trình duyệt dưới tải, nhiều host, hoặc preset full 60 giây × 3 trên mọi tổ hợp. Tham số và giới hạn được ghi trong từng JSON. [Lệnh chạy và định nghĩa chỉ số](../BENCHMARK_METHODOLOGY.md)
