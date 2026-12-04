# Phương pháp benchmark GGD

Phase 2.5F dùng `benchmark:acceptance` với kế hoạch cố định, khóa theo suite, manifest lần thử và report theo nhóm. Mỗi lượt đo ghi cả cờ ngưỡng và trạng thái tiến trình. `--include` tổng hợp các thư mục kết quả cùng cấu hình. `groups.json` cho mỗi chỉ số ghi số mẫu ở cấp lượt, trung vị, min, max và range. Percentile trong một lượt áp dụng trên mẫu giữ lại, kể cả với soak dài. [Cấu hình và ngưỡng Phase 2.5F](benchmarks/FINAL_STRESS_TEST.md)

Phase 2.5A đo GGD trên WebSocket thật với JSON v1, mô phỏng 60 Hz, snapshot 20 Hz và tối đa 64 phiên. `run.mjs` khởi động một tiến trình Node riêng chạy `startGameServer` trên cổng loopback do hệ điều hành cấp. Tiến trình tạo tải dùng `ws`, join theo giao thức và chỉ gửi input như client online. IPC cục bộ bắt đầu/kết thúc đo, lấy số liệu tổng hợp và đóng server. Bài mô phỏng tính công bằng là phép đo riêng có thể đặt trạng thái ban đầu.

## Định dạng snapshot Phase 2.5C

- `--format legacy|compact` mặc định legacy. Compact yêu cầu server trả đúng subprotocol. `--compression on` yêu cầu cả hai phía thương lượng permessage-deflate. Cấu hình thử giới hạn 8 tác vụ zlib đồng thời, cửa sổ 12 bit, ngưỡng 1024 byte, mức nén 1, memLevel 4 và tắt context takeover hai chiều.
- `snapshotBytes` đo UTF-8 trước nén, ghi theo send được server chấp nhận. `client.tcpInboundBytes` đo chênh lệch `net.Socket.bytesRead` phía client sau upgrade, gồm phần frame WebSocket và control đã đọc nhưng thiếu header TCP/IP và retransmission. Hai cửa sổ server/client bắt đầu và kết thúc lệch thời điểm IPC. Đọc bù sau pause có thể gồm byte được server gửi từ trước cửa sổ.
- `snapshotDecodeMs` gồm đổi Buffer sang chuỗi, parse, tái dựng và validate. Giải nén của `ws` hoàn tất trước callback nhận tin. `serializationMs` gồm lọc/nhóm sự kiện, tạo wire representation, stringify và đếm byte. `snapshotEncodeMs` và `snapshotStringifyMs` đo riêng hai đoạn. Broadcast fan-out bản mới loại phần encode lazy khỏi thời gian, trong khi baseline Phase 2.5B tính biến thể riêng lúc đang fan-out.
- `--trace` tách tối đa 256 snapshot thô của một slot ra tệp `*.trace.json`. Chạy trace riêng khi cần đo hiệu năng. `node scripts/benchmark/snapshot-audit.mjs <thư-mục-trace>` kiểm tra round trip và ghi số byte UTF-8, quantization, owner index và delta thử nghiệm vào `audit.json`.

[Ma trận và báo cáo](benchmarks/SNAPSHOT_OPTIMIZATION.md)

## Chạy lại

```powershell
npm run benchmark:smoke
npm run benchmark -- --scenario movement,pvp --clients 1,8,16,32,64 --warmup 2 --duration 6 --cooldown 0
npm run benchmark -- --scenario idle,pve,burst,churn --clients 64 --warmup 2 --duration 10 --cooldown 0
npm run benchmark -- --scenario idle,pve,burst,churn,slow --clients 1,16,32 --warmup 1 --duration 3 --cooldown 0
npm run benchmark -- --scenario slow --clients 64 --warmup 2 --duration 30 --cooldown 0 --slow-clients 1
npm run benchmark -- --scenario movement --clients 64 --warmup 2 --duration 8 --cooldown 0 --metrics on,off --repetitions 3
npm run benchmark -- --scenario pvp --clients 8 --warmup 2 --duration 6 --cooldown 0 --latency 50 --jitter 5
npm run benchmark:fairness
npm run benchmark:full
npm run benchmark:soak
```

`benchmark:smoke` chạy bảy kịch bản với 8 client, 1 giây làm nóng và 3 giây đo. `benchmark:full` thử 7 kịch bản ở 5 mức client, mỗi cấu hình làm nóng 10 giây, đo 60 giây, lặp 3 lần. `benchmark:soak` mặc định chạy churn với 64 client, làm nóng 10 giây và đo 300 giây. Preset nhận tham số ghi đè. Chạy tuần tự trên cùng máy trong các lần so sánh và giữ Node, cấu hình, seed, thời lượng, chế độ và loại tải tương đương.

`--mode pve|pvp` chọn chế độ máy chủ. Kịch bản combat lấy mode tương ứng và burst mặc định chạy PvP. `--seed` mặc định 2025, điều khiển quỹ đạo, nhịp thao tác và jitter. Phiên socket, UUID và lịch event loop vẫn thay đổi giữa các lần. `--churn-clients` mặc định 2, `--churn-interval` mặc định 2 giây và `--slow-clients` mặc định 1. `--help` liệt kê đầy đủ tham số.

## Kịch bản

| Tên | Workload |
| --- | --- |
| `idle` | Join, nhận snapshot và gửi ping thăm dò |
| `movement` | Hướng di chuyển và ngắm quay liên tục theo seed, nhịp mục tiêu 34 ms mỗi input |
| `pve` | Tiếp cận dummy, chém, nhảy, dash, parry theo telegraph và dùng Tam Kiếm Trận |
| `pvp` | Tiếp cận player còn HP gần nhất theo snapshot đã nhận, gửi cùng nhóm thao tác như PvE |
| `burst` | Các client gửi Tam Kiếm Trận đồng loạt theo chu kỳ 3,6 giây. Gameplay quyết định lúc phóng, cooldown, va chạm và trần phi kiếm |
| `churn` | Workload tiếp cận dummy. Đóng một nhóm socket, đợi client thấy đóng, rồi join lần lượt. Khi nhận `SERVER_FULL` trước welcome, thử lại tối đa ba lần sau 25, 50 và 100 ms. Ghi riêng số lần retry và từ chối ở server |
| `slow` | Các client thường chạy workload di chuyển. Nhóm slow gọi `ws.pause()` sau warm-up để dừng đọc socket TCP và ngừng gửi input |

Client xử lý toàn bộ snapshot bằng parser dùng chung. Ping JSON dùng nonce và được luân phiên qua roster theo nhóm mỗi 100 ms. Client phản hồi heartbeat control theo hành vi của `ws`. Mọi lệnh dùng đúng `seq`, `action.id`, chế độ và rate limit. Máy chủ quyết định điều kiện thực thi.

## Chỉ số

| Nhóm | Cách đo |
| --- | --- |
| Simulation | `simulationMs` đo `GameWorld.step`. `projectileStepMs` đo cập nhật và va chạm khi có kiếm. `actualTickHz` bằng số tick thực thi chia cửa sổ đo monotonic |
| Scheduler | `fullTickMs` đo từ đầu mỗi bước tới bước kế tiếp hoặc cuối callback, với snapshot tính vào bước cuối. `schedulerCallbackMs` đo cả callback, kể cả callback không đủ thời gian để chạy tick. Overrun là thời lượng lớn hơn 16,67 ms ở 60 Hz |
| Tick chậm | `schedulingDelayMs` đo thời gian ngoài lịch tick theo accumulator và phần elapsed bị cắt. `catchUpSteps` đếm số bước từ bước thứ hai trong callback. `discardedScheduleMs / 16,67` là số bước tương đương của thời gian bị bỏ sau trần năm bước. `coalescedSnapshots` đếm kỳ snapshot gộp |
| CPU và bộ nhớ | `process.cpuUsage()` tách user/system, phần trăm tính theo một lõi logic. RSS, heap used/total là byte của tiến trình server. Timeline lấy mẫu khoảng mỗi giây. `monitorEventLoopDelay` dùng độ phân giải 10 ms và số liệu được đổi từ nanosecond sang millisecond. ELU lấy chênh lệch `performance.eventLoopUtilization()` |
| Snapshot | Đếm snapshot tạo, lượt mã hóa và người nhận. `snapshotCreateMs` đo tạo trạng thái. `serializationMs` gồm lọc sự kiện, JSON stringify và đếm byte UTF-8. `broadcastFanoutMs` đo vòng gửi, có thể gồm mã hóa riêng cho người mới. `snapshotPipelineMs` đo tổng các bước |
| Networking | Đếm payload đến handler và payload giao cho `ws.send`, theo UTF-8 hoặc byte raw. Các byte này loại framing, TCP/IP, retransmission và heartbeat control. `connectionAttempts` đếm kết nối đã qua WebSocket upgrade, `connectionsJoined` đếm join được cấp ID. Đếm từ chối, đóng socket, validation, rate limit, socket/send errors và ngắt vì backlog/heartbeat |
| Hàng đợi gửi | Lấy `bufferedAmount` trước/sau khi gửi, báo cực đại quan sát và timeline theo tổng queue/current max của từng socket. Chỉ số chỉ phản ánh hàng đợi mà `ws` báo |
| Gameplay | Đếm player, dummy sống, projectile, độ sâu hàng đợi action/event và đỉnh phi kiếm lúc phóng. Accepted nghĩa là đã vào hàng đợi. Rejected gồm input/action cũ, trùng hoặc player gục. Expired đếm yêu cầu bị bỏ theo hạn ở hàng đợi và bộ đệm còn chờ. Đếm loại bỏ khi hàng đợi đầy, từ chối do trần phi kiếm, gục/hồi sinh, melee/parry/projectile, event overflow và bản sao phản hồi giao cho socket |
| RTT và jitter | RTT là monotonic elapsed từ lúc lên lịch ping JSON tới lúc xử lý pong cùng nonce. Inter-arrival là chênh thời gian giữa hai snapshot đã parse liên tiếp trên cùng kết nối. Jitter từng mẫu bằng trị tuyệt đối của chênh lệch hai interval liên tiếp, gộp mẫu từ các kết nối trong cửa sổ đo |

Percentile dùng nearest-rank. Server giữ tối đa 8.192 mẫu gần nhất cho mỗi chuỗi đo, client giữ 65.536 và timeline giữ tối đa 901 mẫu. Min/max, số mẫu và mean của chuỗi percentile tính trên cả cửa sổ. Các phiên đo dài có thể dùng percentile của phần cuối cửa sổ, được thể hiện qua `retained`. Trạng thái gameplay sau warm-up được giữ để đo tải đang chạy. Bộ đếm và đồng hồ đo bắt đầu lại.

WebSocket nhận input, callback hoàn tất ghi và heartbeat chạy ở những callback riêng. Chi phí đó góp vào CPU tiến trình và ELU, nằm ngoài thời lượng full tick. Báo cáo so sánh full tick với ngân sách mô phỏng và dùng CPU/ELU để quan sát tải tổng.

## Điều kiện mạng và độ trễ

Phase 2.5D hỗ trợ `--uplink`, `--downlink`, `--jitter` và `--spike` cho delay FIFO ở rìa ứng dụng. `--latency` vẫn đặt delay đối xứng khi thiếu hai cờ hướng. Spike thêm thời gian cho mỗi tin thứ 29 theo từng chiều. Dùng `benchmark:responsiveness` cho clock Canvas headless và `benchmark:parry` để chạy quét timing 60 Hz có thể tái lập. [Cách đo và giới hạn](benchmarks/LATENCY_RESPONSIVENESS.md)

`--latency` và `--jitter` trì hoãn JSON theo FIFO ở hai chiều tại load client. Ví dụ `--latency 50 --jitter 5` đặt delay cơ sở 50 ms mỗi chiều với nhiễu đều ±5 ms. TCP loopback vẫn chạy bình thường. Điều kiện này mô phỏng lịch giao tin ở tầng ứng dụng. RTT không cho giá trị chính xác của độ trễ một chiều.

Trong `slow`, `ws.pause()` dừng đọc socket bên nhận và cho phép bộ đệm kernel hấp thụ dữ liệu trước khi Node báo queue. Thời gian lấp bộ đệm và ngắt vì backlog phụ thuộc hệ điều hành. Kịch bản đo dừng nhận hoàn toàn. Những client còn lại vẫn đo ping và snapshot. Lượt có một client duy nhất không có client đối chứng trong cùng lượt.

Giao thức hiện tại không gắn action ID vào combat event. `lastProcessedSeq` xác nhận input đã dùng để cập nhật player. Báo cáo vì thế không gán RTT cho một hit cụ thể. Trình duyệt còn có khoảng 100 ms nội suy cộng thời gian vẽ.

## Lưu kết quả và dọn tài nguyên

Phase 2.5E xuất JSON/CSV/Markdown trong `benchmarks/results/phase25e/`. Fixture GameWorld, duel WebSocket có kiểm soát, tải thường và Chrome được báo riêng. Các phép đo cue dùng bounds từ trao đổi CDP để đối chiếu với clock server. Phép mô phỏng dùng chung một clock 60 Hz, nên không cần đồng bộ clock. [Thí nghiệm, cấu hình và lệnh](benchmarks/PVP_FAIRNESS_BALANCE.md)

Bộ đo chi tiết được truyền tùy chọn qua `startGameServer({ metrics })`. Lệnh server thường không dùng bộ đo. Worker dùng `reset()` khi bắt đầu và `stop()` khi kết thúc để tắt event-loop monitor. `--metrics off` bỏ các hook trên đường gameplay và vẫn đo CPU, ELU, bộ nhớ, tick counter tổng và telemetry client. Benchmark không mở endpoint hoặc chép input, payload, ID người chơi hay biến môi trường vào report.

Mỗi lượt ghi một JSON. Mỗi thư mục run có `summary.csv` và `summary.md`. Tệp raw mặc định ở `benchmarks/results/` và được Git bỏ qua. Worker đóng timer và WebSocket khi kết thúc hoặc ngắt IPC. Báo cáo đối chiếu active connection, session, player, projectile, input chờ và combat event sau khi rời phiên và tắt server. Soak theo dõi RSS/heap theo thời gian mà không gọi GC cưỡng bức.

Server và load generator chạy ở hai tiến trình trên cùng máy. CPU server loại CPU của generator nhưng vẫn chịu tranh chấp tài nguyên. Load client parse snapshot và không vẽ Canvas. Tần số gần 60/20 Hz, full tick p95 dưới 16,67 ms và sạch tài nguyên là chỉ báo kỹ thuật cục bộ. [Kết quả baseline](benchmarks/BASELINE.md)

## Mở rộng Phase 2.5B

- `--slow-clients` đặt số slot mục tiêu, `--slow-start` đặt thời điểm tính từ đầu cửa sổ đo và `--slow-stagger` đặt khoảng cách giữa các lần pause. `--slow-pause 0` là dừng đọc suốt lượt. Giá trị dương gọi `ws.resume()` sau số giây đó. `--slow-reconnect` thử mở lại nếu client quan sát close. `ws.pause()` tác động lên đọc thật ở tầng socket. Với socket vẫn đang pause, client có thể quan sát close muộn hơn server.
- `--traffic pvp|pve|burst|movement` đặt tải gửi trong kịch bản slow hoặc churn. `--reconnect-timing early` mở lại ngay sau khi bắt đầu đóng, `client-close` đợi callback tại client, còn `slot-release` đợi IPC thấy tổng slot đã giảm. Chế độ cuối phục vụ đo kiểm trên loopback, không phải giao thức client. Retry benchmark chờ 25/50/100 ms khi nhận `SERVER_FULL` hoặc HTTP 503 và đếm riêng từng lần thử lại.
- Nhóm healthy và nhóm được lên lịch pause được xác định từ đầu. Mỗi nhóm có snapshot nhận/s trên số client ban đầu, phân vị RTT, inter-arrival/jitter, gap lớn nhất và throughput. Nhóm pause có thể gồm các mẫu trước khi pause, sau khi resume và sau khi vào lại. Gap chỉ tính giữa hai snapshot trên cùng một socket. Server đếm ngắt vì backlog độc lập với thời điểm client quan sát.
- `slotReleaseMs` tính từ lúc server khởi tạo close hoặc lần đầu quan sát socket đóng đến khi slot, player và tài nguyên owner được thu hồi. `sessionCleanupMs` chỉ đo thân cleanup. `closeToTransportMs` dùng các lần có dấu thời gian đóng trước callback close; `transportOnlyReleases` đếm trường hợp server chỉ thấy đóng khi callback đến. `joinAdmissionMs` dùng đồng hồ server từ upgrade đến khi cấp UUID, còn `reconnectMs` dùng đồng hồ generator từ lúc xử lý đóng đến welcome mới. Không suy ra thời gian giữa hai host từ các đồng hồ này.
- `abnormalCallbacks` giữ tối đa 32 mẫu gần nhất khi callback vượt 16,67 ms hoặc gap scheduler vượt cửa sổ năm bước. Bản ghi gồm fan-out cùng callback, kích thước snapshot, heap, queue và các bộ đếm vòng đời để đối chiếu. Event-loop delay histogram tóm tắt cả lượt.

Để chạy đối chiếu, giải nén `git archive 1eff932` vào thư mục tạm và để thư mục đó dùng cùng `node_modules`. Chạy cùng lệnh ở cả hai bản, thêm `--server-root <thư-mục-archive>` cho bản trước. Đặt `--output` vào hai thư mục khác nhau để giữ dữ liệu gốc. [Điều kiện và chỉ tiêu Phase 2.5B](benchmarks/NETWORK_STABILITY.md)
