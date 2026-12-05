# Phase 3.5D · Phương pháp nghiệm thu persistence

## Cấu hình cố định trước khi đo

Tái lập `churn3` và `outage1` của 3.5C bằng cùng worker, PvP, compact, seed 33, warmup 2 giây và cooldown 0,5 giây. Churn chạy 60 giây với autosave 30 giây và retention thử 1,2/2/0,5 giây. Sau vòng renew/fresh đầu, worker tiêm lỗi `57P03` trước SQL trong 3,5 giây và giữ pool theo lịch cũ. Outage đo 8 giây gameplay trước khi relay bị cắt, dùng autosave thử 1,2 giây. Development tiếp tục dùng 30 giây, retention 15/30/5 giây, hai job ghi, 64 owner, pool bốn connection và tám chỗ đợi.

Giữ cách lấy mẫu của 3.5C. `Samples` giữ vòng 8.192 giá trị, tính percentile nearest-rank bằng `ceil(p*N)`. Finalization giữ mọi kết quả hoàn tất trong cửa sổ, kể cả skip/lỗi, từ `finalSince` đến terminal. Cổng p95 ≤ 4.000 ms và max < 10.000 ms áp dụng cả cửa sổ gameplay lẫn drain. Autosave queue p95 ≤ 750 ms tính từ enqueue đến dispatch trên các job dispatch trong cửa sổ gameplay trước fault. Lượt đang chờ khi kết thúc cửa sổ được báo riêng qua tuổi và độ sâu hàng đợi. Giữ cổng autosave execution p95 ≤ 250 ms, max dirty age ≤ 35.000 ms, resume p95 ≤ 350 ms và các cổng Phase 3.5C khác.

Snapshot gap phía client dùng 65.536 mẫu gần nhất của cohort khỏe. Tỷ lệ overrun chia số tick vượt 16,67 ms cho toàn bộ số tick thực thi trong cửa sổ, giữ nguyên ngưỡng 0,1%. Max và count phía server bao phủ toàn cửa sổ, kể cả khi vòng mẫu percentile quay vòng.

## Cổng bổ sung

Mọi attempt giữ trong ledger cùng kết quả lỗi. Đối với phép thử có ghi được kiểm độc lập, PostgreSQL phải có đúng expected version và X/Y, đồng thời chỉ một thế hệ có quyền ghi. Sau shutdown, bốn nhóm tài nguyên transport, runtime, scheduler và pool đều phải về 0. Khi DB unavailable, confirmed/equivalent/unresolved phải cộng bằng số dirty được đưa vào drain, với deadline tuyệt đối 10 giây và dung sai đo tối đa 250 ms. Dữ liệu lỗi được đối chiếu theo kết quả thực tế. Độ trễ của traffic fault không dùng thay cho chứng cứ gameplay thường. Các ngưỡng này giữ nguyên qua tất cả lần chạy lại.

Cổng payload compact PvP 64 theo Phase 2.5F là `11,96 × 1,1 = 13,156 MiB/s` tính từ payload snapshot server chấp nhận gửi. Quan sát GC và profile CPU dùng lượt chẩn đoán riêng. Kiểm cổng hiệu năng dùng lượt có instrumentation cùng mức giữa các cấu hình đối chiếu.

## Baseline và nguồn bằng chứng

Kiểm tra trực tiếp working tree 3.5C tại HEAD `10388169cfa81f9d8ea5c2af0252296ff8780b2d`. PostgreSQL 18.6 có bảy bảng, 51 cột nghiệp vụ, sáu migration 001–006 và zero pending. Typecheck và Vite build đạt, test thường 134/134 và PostgreSQL/WebSocket 52/52. Mã nguồn 3.5C chưa commit được sao chép vào `benchmarks/results/phase35d/source-before` trước khi thay đổi. Nhánh `source-trace-before` thêm trace mà không đổi dispatch/retry. Hai export không chứa .env. Các tiến trình máy chủ, generator và PostgreSQL dùng cùng máy Windows 10.0.26200, AMD Ryzen 7 7435HS, 16 CPU logic, 15,69 GiB và Node v24.11.1. Các bài chạy dùng `ggd_test` và schema tạm riêng. Một số runner ở các schema khác hoạt động đồng thời trên cùng máy, gồm soak kéo dài và các lượt đo ngắn. Từng kết quả giữ mọi overrun quan sát được.

Cấu hình PostgreSQL đo là 4 connection, 8 chỗ đợi, acquisition timeout 2.000 ms, idle pool timeout 10.000 ms, statement timeout 5.000 ms và driver query timeout 6.000 ms. Trong các lượt có DB verification, worker giữ checkpoint xác nhận đã commit và generator đối chiếu version/X/Y qua pool riêng sau khi worker đã đóng. Báo cáo chỉ lưu số đối chiếu và số sai.

## Bằng chứng nguyên nhân

### Queue autosave trước outage

Ba phép tái lập trước sửa của 64 client ghi p95 3.149,47 / 3.250,62 / 3.186,64 ms với 151 / 150 / 149 mẫu dispatch; ngưỡng vẫn là 750 ms. Trace chẩn đoán thêm xác nhận 3.196,29 ms với 151 mẫu. Tại cạnh trước disconnect còn 51 owner ở hàng đợi. Trong trace gồm phần warmup, 185 transaction có p95 acquire 0,27 ms, UPDATE 1,38 ms, COMMIT 1,28 ms và toàn job 9,04 ms. Chỉ một lần dispatch bị defer vì foreground. Khoảng cách giữa hai dispatch có p95 khoảng 110 ms và thường theo cặp.

Poll mặc định 100 ms từng là điểm duy nhất để refill queue khi chỉ có autosave. Hai job mỗi tick poll cho khoảng 20 lượt khởi chạy/giây, dưới nhu cầu có thể tới 64/1,2 ≈ 53,3 lượt/giây. Đây là trần từ lịch scheduler. Thời gian checkout/SQL trong trace và việc phần backlog xuất hiện trước cắt relay xác định rõ pha gây chờ. Bản sửa dùng slot vừa giải phóng để dispatch mục đã sẵn sàng theo priority/FIFO, qua cùng cổng foreground và cùng giới hạn hai job.

### Finalization gần 4,3 giây

Lượt 8 client từng có p95 4.302,78 ms tại 3.5C; hai phép tái lập 8 client ghi 4.273,27 và 4.317,78 ms. Lượt 8 đầu đạt 2.307,93 ms, khi lượt 64 tương ứng trượt 4.288,65 ms. Điều này loại giả thiết lỗi cố định theo số client.

Trace 8 client giữ đủ 12 finalization. Hai owner có lỗi ngay từ autosave trước lúc despawn 338 và 661 ms. Khi chụp X/Y, cả hai đã có ngân sách retry. Sau wake, chúng nằm trong queue thêm 1.532 và 1.859 ms vì slot nền bị foreground giữ. Lượt dispatch tiếp theo bắt đầu khoảng 2.281 ms kể từ despawn và nhận lại `57P03` ngay trước lúc fault kết thúc. Scheduler sau đó đợi đủ 2.000 ms cộng 68 ms tới poll. SQL thật ở attempt cuối tốn khoảng 2,5 ms tính cả acquire/BEGIN/UPDATE/COMMIT, rồi giải phóng owner ngay. Finalization p95 là 4.351,39 ms. Hai mẫu chậm chiếm phần đủ lớn trong 12 quan sát để p95 nearest-rank chọn đuôi.

Trace 64 client giữ 72 finalization. Có 61 owner retry một lần và ba owner retry hai lần. Mẫu chậm vì hai retry vẫn xuất hiện, nhưng số lượng nằm phía trên vị trí nearest-rank p95, nên p95 là 3.339,54 ms. Khác biệt giữa các lượt nằm ở slot và timer quanh thời điểm fault tắt, cộng với vị trí phân vị. Mẫu chậm dùng tối đa 0,3 ms checkout tại attempt thành công. Không có row lock tại fault giả, vốn ném trước SQL; attempt thành công dùng thời gian statement quan sát được thay vì gán thời gian đó cho row lock.

Bản sửa áp dụng hẹp cho finalization gặp lại `57P03` ở một retry đã đủ hạn nhưng phải chờ. Thời gian từ lúc retry đủ hạn đến dispatch được trừ vào khoảng chờ kế tiếp, với sàn một giây. Lượt ghi đầu, autosave còn active, timeout statement và các lỗi khác giữ backoff 1/2/4 giây. Trần ba retry, deadline, CAS và xử lý unknown COMMIT giữ nguyên. Test deterministic dựng lại thứ tự và kiểm lặp cùng projection/version trước lần commit.

## Fault fixture và dữ liệu độc lập

| Fault | Trạng thái và biên | Invariant kiểm tra |
| --- | --- | --- |
| DB_BUSY và timeout statement | Connection đang bận hoặc bảng đang khóa khi autosave đến hạn | Giữ revision, retry hữu hạn, version chỉ tăng sau commit |
| CAS xung đột hoặc scope sai | External writer nâng version, hoặc character/account/map không khớp | Không rebase hay ghi đè. Thiết lập fresh đọc lại bằng khóa hàng |
| Pre-COMMIT `57P03` | Worker ném trước transaction, driver benchmark sau đó chạy SQL thật | Retry theo ngân sách ban đầu, final projection và version ghi nối tiếp |
| COMMIT request rớt | Relay không chuyển câu COMMIT đến PostgreSQL sau UPDATE. Row ban đầu version 0 | Recovery thấy khác, báo unresolved. Kết nối độc lập thấy version 0 |
| COMMIT reply rớt | PostgreSQL đã COMMIT, relay bỏ CommandComplete | Recovery thấy equivalent, kết nối độc lập thấy version 1, một UPDATE thực tế |
| Khóa row qua deadline | Row version 2 đã commit, backend dirty cố final save sau IPC disconnect | Process EXIT 1 trong deadline đo, một unresolved, version 2 giữ nguyên |
| Outage lúc shutdown | Relay ngắt sau cửa sổ gameplay, fixture PostgreSQL tiếp tục chạy | Nêu đầy đủ dirty/unresolved, kết thúc có giới hạn, dọn slot và pool |
| SIGKILL trước/sau checkpoint | Backend có dirty X/Y chưa đến hạn, hoặc đã quan sát version 2 từ DB | Fresh AUTH/JOIN/ACK, UUID mới, chỉ trạng thái đã commit được nạp |

Hồi quy sau sửa đạt typecheck, Vite build, 136/136 test thường và 52/52 mục PostgreSQL/WebSocket. Case 64 xác thực kiểm từng biên với 64 retained, rồi 64 finalizing và zero entity, hai job active và 62 mục chờ. Các JOIN trong lúc giữ slot bị chặn, kể cả chủ cũ lẫn account ngoài. Khi mở writer, kết nối độc lập đọc 64 row ở version 1. Các test logout, revoke, disable account và lease, same-entity resume, defeat/respawn, legacy/compact và guest vẫn đạt.

## Chrome và Windows

Chrome headless qua CDP dùng schema tạm, retention 1,2/2/0,5 giây. Lượt đầu sai giả định test rằng X/Y phải đứng yên khi phi kiếm gây recoil. Harness lượt hai xác nhận runtime X/Y tiếp tục mô phỏng trong grace, UUID và HP giữ qua resume, còn PostgreSQL checkpoint chưa đổi. Lượt hai tiếp tục expiry, final save, fresh JOIN, chuyển động mới, gửi IPC tới launcher thật, mở lại backend và xác nhận X/Y/version bằng DB. Trang offline render và chạy input độc lập. Tệp lỗi của lượt đầu được lưu ở `browser-1`.

Thử Ctrl+C riêng dùng console Windows cô lập, hai lần `CTRL_C_EVENT`, launcher và Vite thật. Quan sát một báo cáo shutdown backend, cổng đóng và launcher exit 0 trong 541 ms ở guest. Lượt Chrome xác thực kiểm dirty shutdown qua IPC đến launcher, cùng coordinator phía backend.

## Profiling full tick

Hai lượt hiện tại cùng 64 client, PvP compact, seed 33, 2/60/0,5 giây warmup/đo/cooldown, auth và autosave 30 giây. Chỉ khác cấu hình retention. Hai lượt có CPU profiler chu kỳ 5 ms và cùng cơ chế đo stage. Cả hai đối chiếu 64/64 checkpoint qua DB độc lập. Bản đo có co-load với phép xác minh khác cùng máy, lưu riêng với workload thường.

| Stage p95 (ms) | Retention tắt | Retention bật |
| --- | ---: | ---: |
| Full tick | 6,412 | 6,526 |
| World simulation, gồm quan sát dirty | 0,267 | 0,268 |
| Projectile step | 0,109 | 0,104 |
| Snapshot projection | 0,048 | 0,047 |
| Snapshot encoding | 0,025 | 0,024 |
| Fan-out | 6,617 | 6,628 |
| GC pause | 0,470 | 0,445 |

CPU samples có stack fan-out/writev khoảng 4.143/4.454 ms trên cửa sổ 60 giây. Stack auth registry khoảng 235/201 ms, GameWorld khoảng 188/116 ms và scheduler dirty/queue khoảng 23/39 ms. Các nhóm stack có thể chồng lấn. Payload tương ứng 11,93/11,92 MiB/s, loop delay p99 17,45/17,58 ms. Bằng chứng hiện tại cho thấy fan-out chi phối các tick có snapshot. Bật retention trong tải ổn định thay đổi full tick p95 khoảng 0,11 ms. Chênh lịch sử 4,32/4,87 ms ở 3.5A lên 6,36/6,79 ms ở 3.5B chưa thể quy cho một thay đổi riêng lẻ. Repo gộp 3.5A và 3.5B trong cùng commit khả dụng, thiếu một commit 3.5A chính xác để đo trực tiếp. Không đổi combat, fan-out hay cửa sổ lease theo profile này.

Đối chiếu JSON lịch sử cho thấy stage fan-out p95 tăng từ 4,284 ms ở 3.5A lên 6,389 ms ở 3.5B, trong khi simulation p95 giảm từ 0,281 xuống 0,207 ms. Payload 12,01 và 11,97 MiB/s gần nhau. Các cấu hình renewal/reconnect khác nhau, nên đây là định vị nét thay đổi trong phép đo, chưa xác định được nguyên nhân hệ thống của thời gian writev/fan-out tăng.

Đo lại commit 3.5B `1038816` bằng `git archive` riêng, chọn mỗi ô 64 client một lượt trong harness gốc. Retention tắt/bật đo full tick p95/p99 6,44/7,09 và 6,30/6,98 ms. Fan-out p95 tương ứng 6,46 và 6,35 ms. Kết quả 3.5B được tái lập trong cùng dải với profile hiện tại. Không dùng lại số 3.5A như baseline tương đương tuyệt đối.

## Tái lập với nguyên cổng

| Lượt | 8 client churn p95 (ms) | 64 client churn p95 (ms) | 64 client queue p95 trước outage (ms) |
| --- | ---: | ---: | ---: |
| Phase 3.5C gốc | 4.302,78 | 3.314,92 | 3.158,89 |
| 3.5D trước sửa 1 | 2.307,93 | 4.288,65 | 3.149,47 |
| 3.5D trước sửa 2 | 4.273,27 | 3.377,14 | 3.250,62 |
| 3.5D trước sửa 3 | 4.317,83 | 4.280,09 | 3.186,64 |
| 3.5D sau sửa 1 | 3.377,14 | 3.326,87 | 11,06 |
| 3.5D sau sửa 2 | 3.381,54 | 3.386,64 | 11,83 |
| 3.5D sau sửa 3 | 3.325,86 | 3.378,72 | 11,11 |
| Ngưỡng | 4.000 | 4.000 | 750 |

Sáu lượt churn và sáu lượt outage sau sửa đạt toàn bộ cổng tương ứng. Ở outage 64, số mẫu dispatch trước fault tăng từ 149–151 lên 420–422. Sau khi cắt relay, ba drain ở 64 client kết thúc 7.116,60–7.129,24 ms và báo đủ 29, 35, 30 projection chưa xác nhận. Cả 64 checkpoint trước fault trong từng lượt khớp DB độc lập. Số dirty lúc shutdown thấp hơn do throughput autosave trước fault tăng. `before-2-outage` còn trượt overrun trong cửa sổ ngắn, kết quả được giữ nguyên trong ledger.

Trace sau sửa giữ 264/1.615 event churn ở 8/64 client với zero dropped. Hai owner ở 8 client và bốn ở 64 client đi qua đúng hai backoff 1.000/1.000 ms. Finalization p95 là 3.384,18/3.359,03 ms và 8/8, 64/64 checkpoint khớp DB. Trace outage 64 giữ 2.957 event trong cửa sổ trước fault. Có 422 yêu cầu autosave, 422 hoàn tất, 124 coalescing, hai lần defer foreground, queue peak 8 và dirty age peak 1.284,08 ms. Queue p95 11,33 ms với 422 mẫu, cùng định nghĩa trước sửa.

Giới hạn logic sau pool là tối đa 12 operation đã tiếp nhận, gồm bốn chỗ đang chạy hoặc đang được cấp connection và tám chỗ chờ thêm. `pg.waitingCount` có thể quan sát 12 ngay trong callback gửi burst đồng bộ trước khi pg cấp bốn slot. Báo cáo giữ cả snapshot tức thời đó lẫn timeline định kỳ. Kiểm cổng đếm `admitted` ở biên ứng dụng và `connections` ở pool. Test saturation đồng thời thử các request thừa bị từ chối.

## Workload thường và ảnh hưởng tải đồng thời

Mỗi quy mô chạy đủ ba lượt PvP compact, 60 giây, autosave 30 giây. Bảng giữ khoảng của ba lượt với các phép đo riêng trong `ordinary`.

| Client | Full tick p95 / p99 (ms) | Overrun từng lượt | Gap khỏe p99 (ms) | AUTH / JOIN p95 (ms) | Shutdown confirmed | Qua mọi cổng |
| ---: | --- | --- | --- | --- | --- | --- |
| 8 | 1,09–1,13 / 1,25–1,30 | 0 / 0 / 0 | 63,38–63,52 | 38,34–42,83 / 55,54–58,17 | 8/8 mỗi lượt | 3/3 |
| 32 | 3,11–3,28 / 3,54–3,70 | 0 / 2 / 1 | 64,71–64,99 | 6,65–8,17 / 59,66–60,31 | 31/31, 32/32, 31/31 | 3/3 |
| 64 | 6,34–6,40 / 6,88–7,36 | 5 / 0 / 7 | 67,67–68,06 | 1,87–2,34 / 58,94–60,15 | 64/64, 64/64, 63/63 | 1/3 |

Mỗi lượt ở từng quy mô đạt tốc độ 59–61 Hz, snapshot 19–21 Hz và zero unexpected healthy close. 64 client đạt payload 11,91–11,95 MiB/s và giữ đúng checkpoint trong cả ba lượt. Hai lượt 64 bị trượt riêng cổng overrun 0,1%. Một lượt trace sau sửa của outage 64 cũng có một overrun trên 481 tick, với fan-out 32,01 ms và không có backlog socket tại mẫu đó. Ba lượt outage gốc không bật trace đều đạt. Ở matrix 64 client, callback bất thường tốn tới 72,01 ms trong fan-out. Raw ghi nhận stage kẹt và bối cảnh co-load, chưa chỉ ra nguyên nhân ở tầng OS hay TCP. Các lượt kiểm soát được chạy nối tiếp ngoài soak để kiểm tra độ lặp.

Ba lượt 64 client `ordinary-64-serial` dùng cùng seed, codec, thời lượng và cổng, sau khi các runner khác đã kết thúc. Cả ba đạt và có zero overrun. Full tick p95/p99 lần lượt 6,28/7,00, 6,37/7,09 và 6,33/6,89 ms. Gap p99 67,38–67,88 ms, payload 11,94–11,96 MiB/s. Mỗi lượt xác nhận 63/63 projection dirty, đọc khớp 64/64 row qua kết nối độc lập và dọn tài nguyên. Đây là đối chứng có kiểm soát placement mà không sửa ngưỡng hoặc loại mẫu.

Máy phát tải của `resume-mixed` ban đầu tái sử dụng token fixture 60 giây từ kịch bản 24 giây. Khi mở cửa sổ thành 60 giây, bốn socket ngoài nhóm renewal vượt hạn token. Lượt kiểm soát giữ TTL 60 giây và ghi đúng `AUTH_EXPIRED: 4`. Bản chạy 60 giây sau đó dùng TTL fixture 75 giây, giữ token renewal 90 giây, lịch churn, workload, cổng và chính sách auth sản phẩm.

| Ma trận 60 giây | Client | Quan sát | Cổng và DB |
| --- | ---: | --- | --- |
| Idle xác thực | 32 | 0 autosave, 0 dirty khi shutdown | Đạt, 32/32 row khớp |
| Movement | 32 | 64 autosave, shutdown confirmed 32/32 | Đạt, 32/32 row khớp |
| Retention, resume và fresh | 32 / 64 | 32 / 64 resume cùng UUID và 32 / 64 fresh. Resume p95 62,42 / 62,95 ms | Đạt, mọi checkpoint khớp |
| Resume, renewal và Character API khi pool bận | 32 / 64 | 14 resume ở mỗi quy mô, 28 / 60 renewal. Bốn list trả `503 DB_BUSY` trong đợt cố ý giữ pool ở mỗi quy mô | Đạt sau sửa fixture TTL, mọi checkpoint khớp |
| Một slow receiver | 32 / 64 | Một ngắt và rejoin theo lịch mỗi quy mô; zero unexpected close ở cohort khỏe | Đạt, mọi checkpoint khớp |

Đối chứng `matrix-64-serial` đạt cả ba trường hợp sau khi các runner khác kết thúc. Tất cả có zero overrun, 64/64 checkpoint khớp. Full tick p95 là 6,28 ms ở capacity, 6,53 ms ở mixed và 6,48 ms ở slow receiver.

Lượt chẩn đoán outage 64 có trace được lặp lại với 419 autosave trước fault, queue p95 11,10 ms và zero overrun. Lượt trace có overrun trước đó tiếp tục nằm trong ledger.

Hai cửa sổ stress riêng 64 client, 60 giây, ghi 5.885 save ở kỳ 600 ms và 1.603 save ở kỳ 2.400 ms. Queue p95 lần lượt 10,18 và 5,99 ms, execution p95 3,01 và 7,92 ms, dirty age max 658,19 và 2.468,54 ms. Cả hai đạt cổng và đối chiếu 64/64 checkpoint. Kỳ 1.200 ms chuẩn để tái lập outage tiếp tục được đo riêng. Các kỳ ngắn chỉ dùng trong harness stress.

## Soak 1.800 giây

Lượt 1 chạy 1.800,006 giây, 64 client, autosave 30 giây, grace/hard cap/quiet mặc định 15/30/5 giây. Hoàn tất đủ 29 vòng nghiệp vụ gồm 1.856 renewal, 1.856 lần đọc danh sách, 1.856 lần đọc chi tiết, 88 resume cùng UUID và 28 fresh. Có 1.153 tiếp xúc sát thương với entity retained. Kết nối PostgreSQL độc lập đọc 64 row trong khi soak chạy, tọa độ đều trong biên, version quan sát từ 55 tới 57 với tổng 3.589 ở lần probe cuối. [Raw probe](../../benchmarks/results/phase35d/soak-probe.json)

Lượt 1 **trượt cổng healthy disconnect**. Vòng renewal cuối ở giây 1.692 với token test hạn 90 giây, nên timeline chuyển từ 64 controller tại 1.780,01 s xuống 0 tại 1.782,03 s, đồng thời 64 entity vẫn retained. Metrics ghi 64 unexpected close, zero lỗi socket, heartbeat timeout, backlog, AUTH_BUSY và DB_BUSY. Server thực thi đúng hạn auth của JWT. Vì phần lớn entity đã finalization trước biên shutdown, drain chỉ chụp một owner còn dirty và xác nhận 1/1 trong 6,58 ms. Giữ nguyên mọi sự kiện kỳ cuối trong báo cáo. Harness lượt sau chèn một vòng renewal riêng ở giây 1.752 và giữ 29 vòng nghiệp vụ cùng cửa sổ 1.800 giây.

| Lượt 1 | Kết quả |
| --- | --- |
| Tick / snapshot | 60,00 / 20,00 Hz |
| Full tick p50 / p95 / p99 / max | 0,14 / 6,51 / 6,94 / 61,27 ms |
| Overrun / số tick | 34/107.997 |
| Gap khỏe p99 / payload | 67,37 ms / 99,04 Mb/s |
| AUTH / JOIN / resume p95 | 2,89 / 60,81 / 68,86 ms |
| Autosave / final save | 3.816 / 42 commit trong cửa sổ |
| Autosave queue / execute p95 | 0,00 / 10,45 ms |
| Finalization p95 / max | 102,48 / 128,05 ms |
| Queue peak / dirty age max | 15 / 30.198,92 ms |
| CPU / RSS peak / heap peak | 18,54% một core / 195,34 / 71,31 MiB |
| Event loop / GC pause p99 | 23,07 / 1,77 ms |
| Entity và owner / PG pool peak | 64 / 4 connection và 0 waiting trong timeline |

RSS lên gần 195 MiB rồi nằm trong khoảng 192–195 MiB ở nửa còn lại của lượt đầu. Heap dùng tối thiểu mỗi cửa sổ 300 giây trong nửa sau là 14,64–17,11 MiB. Cleanup cuối về zero cho transport, entity, owner, job và pool. Đây là quan sát trong cửa sổ đo hữu hạn.

Lượt chạy lại hoàn tất **1.800,008 giây** với toàn bộ 29 cổng đạt, 64 controller còn active ở cuối cửa sổ và zero unexpected healthy close. Giữ 88 resume cùng UUID, 28 fresh, 1.056 tiếp xúc sát thương trên entity retained, 1.920 renewal và 1.856 lần đọc thành công cho từng đường list/details. Có 3.816 autosave và 26 final save trong gameplay. Shutdown giữ cả 64 dirty projection, xác nhận đủ **64/64** trong 34,69 ms. DB độc lập khớp X/Y và version 64/64, tất cả tài nguyên dọn sạch.

| Lượt chạy lại | Kết quả |
| --- | --- |
| Tick / snapshot | 60,00 / 20,00 Hz |
| Full tick p50 / p95 / p99 / max | 0,16 / 6,41 / 6,89 / 61,08 ms |
| Overrun / số tick | 3/108.001 |
| Gap khỏe p99 / payload | 67,74 ms / 100,03 Mb/s |
| AUTH / JOIN / resume p95 | 5,79 / 59,40 / 71,93 ms |
| Autosave queue / execution p95 | 0,00 / 10,73 ms |
| Finalization p95 / max | 115,43 / 115,63 ms |
| Queue peak / dirty age max | 5 / 30.210,18 ms |
| CPU / RSS peak / heap peak | 17,38% một core / 193,73 / 71,42 MiB |
| Event-loop delay / GC pause p99 | 24,23 / 1,44 ms |
| Entity và owner / PG pool peak | 64 / 4 connection và 0 waiting |

Mỗi cửa sổ 1.800 giây giữ toàn bộ denominator cho overrun, mẫu percentile dùng ring theo phương pháp cố định. Lượt đầu vẫn có trạng thái FAIL trong ledger, còn lượt chạy lại làm bằng chứng nghiệm thu sau khi sửa lịch renewal.

## Lệnh tái lập và ledger

```powershell
npm.cmd run db:health
npm.cmd run db:migrate:status
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
node --env-file=.env.local scripts/benchmark/character-browser.mjs --acceptance --launcher benchmarks/results/phase35d/repro-browser
$env:GGD_BENCH_REPETITIONS='3'
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35d/repro-churn finalization-churn
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35d/repro-outage finalization-outage
Remove-Item Env:GGD_BENCH_REPETITIONS
$env:GGD_BENCH_PERSISTENCE_TRACE='1'
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35d/repro-trace finalization-churn
Remove-Item Env:GGD_BENCH_PERSISTENCE_TRACE
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35d/repro-profile finalization-profile
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35d/repro-ordinary finalization-ordinary
$env:GGD_BENCH_COUNTS='32'
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35d/repro-matrix finalization-matrix
Remove-Item Env:GGD_BENCH_COUNTS
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35d/repro-save-stress finalization-save-stress
npm.cmd run benchmark:ws-auth -- benchmarks/results/phase35d/repro-soak finalization-extended
node scripts/benchmark/persistence-report.mjs --output benchmarks/results/phase35d/repro-ledger.json
```

Lượt đối chứng hết token được tái lập bằng `GGD_BENCH_COUNTS=64`, `GGD_BENCH_SCENARIOS=resume-mixed`, `GGD_BENCH_MATRIX_MIXED_TTL_MS=60000` và preset `finalization-matrix`. TTL fixture mặc định của ma trận 60 giây sau sửa là 75.000 ms. `GGD_BENCH_SCENARIOS` chỉ chọn trường hợp đã có trong preset.

Để tái lập bản 3.5C chưa sửa, chạy `scripts/benchmark/authenticated-websocket.mjs <output-mới> finalization-churn` và `finalization-outage` dưới thư mục `source-before` với `node --env-file=<đường-dẫn-.env.local-hiện-có>`. `source-trace-before` dùng cùng lịch trước sửa và có telemetry riêng. Cả hai export dùng `node_modules` của checkout qua junction. Các file JSON gốc giữ theo thư mục từng attempt. Một lần preflight PowerShell truyền tham số `--env-file` sai cú pháp và chưa khởi chạy benchmark. Ledger JSON sinh từ tất cả lượt đo dưới hai thư mục Phase 3.5C và 3.5D, gồm kết quả lỗi, các cổng gốc, profiles và trace chẩn đoán. [Ledger cuối](../../benchmarks/results/phase35d/ledger-final.json)

Tệp sản phẩm bổ sung so với 3.5C gồm `src/server/characters/persistence.ts`, `src/server/db/database.ts`, `src/server/db/repositories.ts` và `scripts/dev.mjs`. Kiểm chứng dùng `tests/persistence.test.ts`, `tests/database/gameplay-auth.test.ts` và các harness `authenticated-websocket.mjs`, `run.mjs`, `worker.mjs`, `LoadClient.mjs`, `character-browser.mjs`, `persistence-report.mjs`. README, kiến trúc, giao thức, quyết định, tiến độ, lộ trình, thiết kế lifecycle, ma trận FR/BR và hai báo cáo nghiệm thu đã cập nhật.

Ledger cuối có 83 bản ghi, trong đó 70 thuộc Phase 3.5D, gồm 67 lượt có cổng đo, hai lượt Chrome và một probe DB. 18 bản ghi Phase 3.5D có lỗi hoặc cổng trượt, gồm đối chứng lỗi có chủ đích, lượt trước sửa, co-load và lỗi fixture. Sau lần hồi quy cuối, kiểm tra `ggd_test` thấy zero schema fixture và zero kết nối khác.
