# Quyết định kỹ thuật

| Quyết định | Lý do và hệ quả |
| --- | --- |
| Thương lượng subprotocol xác thực ở `/play` | Mode auth yêu cầu Origin khớp và AUTH hợp lệ. Legacy JSON và compact s1 tiếp tục dùng định dạng hiện có. |
| Một controller tạm mỗi account và ACK snapshot đầu | Claim đồng bộ trên tiến trình authoritative. Server xác nhận ACK bằng tick và challenge theo socket trước khi nhận gameplay input. |
| Lease cục bộ và batch PostgreSQL | Auth runtime kiểm thời hạn mà không chạm DB trong tick. Batch kiểm session tới hạn và lease 10 giây fail closed khi DB lỗi. |
| Thu hồi runtime sau commit logout | Thông báo nối trực tiếp từ HTTP tới registry, áp dụng trước 204 cho đúng session. Mỗi thao tác async kiểm entry và deadline khi trả về. |
| Dùng Argon2id và JWT HS256 qua thư viện | Hash native async có trần đồng thời và hàng đợi. JWT dùng issuer, audience và thời hạn bắt buộc. Guard kiểm lại phiên PostgreSQL cho mỗi yêu cầu bảo vệ. |
| Giữ một refresh digest hiện tại trên mỗi session | Transaction khóa account rồi session và đổi hash có điều kiện. Phiên có hạn tuyệt đối. Logout dùng bearer để giữ định danh phiên khi cookie xoay đồng thời. |
| Dùng cookie HttpOnly cùng origin và kiểm Origin cho POST | Cookie giữ refresh credential ngoài JavaScript. Vite proxy hỗ trợ loopback. Môi trường HTTPS cần proxy cùng origin, HTTPS/WSS và cookie Secure. |
| Bật auth HTTP bằng cấu hình riêng | Dùng lại cổng game, với ngân sách HTTP, hashing và DB tách khỏi tick. Tích hợp admission WebSocket theo Phase 3.3. |
| Welcome là trang mặc định | Auth bật thì hiện màn tài khoản. Guest dev mở qua `?mode=guest`. Luyện tập qua `?mode=offline` nạp độc lập với backend. |
| Tách màn DOM khỏi module Canvas | Một controller điều phối AuthClient, thao tác đang chờ và vòng đời màn. Gameplay được tải động theo tuyến. |
| Bootstrap dùng refresh và API session hiện có | Sảnh hiển thị danh tính do server kiểm tra. Access token ở bộ nhớ. Logout phân biệt thu hồi đã xác nhận và đăng xuất cục bộ khi kết quả server chưa biết. |
| Roster công bố quota bằng header `Character-Quota` | UI đọc giới hạn từ profile backend, mảng JSON giữ tương thích. Transaction tạo nhân vật kiểm lại quota và ownership. |
| Chọn nhân vật là một nhánh giao diện HTTP | Một detail đang chạy và một ID chờ mới nhất. Handoff dựa trên chi tiết đúng ID thuộc phiên; tích hợp gameplay ở Phase 3.6C. |
| Đối soát roster sau kết quả tạo chưa rõ | Lỗi truyền tải hoặc timeout khóa gửi tiếp cho tới lượt tải roster do người dùng yêu cầu. |
| Dùng sự kiện NetworkClient để hiển thị trạng thái thế giới | Loading và reconnect đọc AUTH, JOIN và ACK thật. Ready sau ACK từ client, quyền input vẫn do server quyết định. |
| Rời thế giới bằng disconnect hiện có | Dọn tài nguyên ngay phía client. Server xử lý entity retained, quyền controller và lưu cuối theo chính sách hiện hành. |
| Menu chặn input cục bộ | Xóa phím và action đang chờ rồi gửi di chuyển trung tính. Mô phỏng và renewal tiếp tục. |
| Dùng chung mô phỏng di chuyển trong `Player` | Online và offline dùng cùng hàm gia tốc, ma sát, trọng lực, nhảy, hướng dash, hồi chiêu và kẹp biên. Offline giữ vòng lặp chiến đấu và hiệu ứng của nguyên mẫu. |
| Đấu trường cố định 1280 × 720 | Mọi client có cùng biên và tọa độ vật lý dù kích thước cửa sổ khác nhau. |
| Snapshot đầy đủ với WebSocket JSON | Dễ kiểm tra và đối chiếu theo tick trong Phase 1. Băng thông tăng theo số người chơi và số client nhận. |
| Snapshot mới nhất cho local, nội suy cho remote và dummy | Cờ dash, pha đánh và HP đổi tại mốc snapshot. Phản hồi hit hiện cùng snapshot chứa HP mới của dummy. |
| `ws` trên máy chủ và WebSocket gốc trong trình duyệt | Giữ ngăn xếp nhẹ. `ws` xử lý truyền tải, giới hạn payload và control ping/pong. [Tài liệu ws](https://github.com/websockets/ws/blob/master/doc/ws.md) |
| Node.js chạy TypeScript và test trực tiếp | Dùng cú pháp TypeScript có thể loại bỏ và kiểm tra kiểu qua `tsc`. Script `dev` khởi động hai tiến trình bằng Node, dùng IPC báo máy chủ dừng khi tiến trình điều phối thoát. |
| Mở rộng giao thức v1 bằng trường tùy chọn | `welcome` thông báo hỗ trợ nhảy/dash, đánh thường và parry riêng. `action.id` phân biệt các lần nhấn và độc lập với `seq` của hướng đi/ngắm. Hàng đợi máy chủ lưu yêu cầu qua các gói di chuyển tiếp theo. |
| Dùng chung máy trạng thái combo | Online và offline dùng cả ba nhịp đất và ba nhịp trên không. Máy chủ xử lý theo tick cố định, offline giữ hit-stop. Mỗi `Player` có chỉ số và cờ trúng riêng. |
| Hạn ATTACK và PARRY tính từ lúc máy chủ nhận | Tầng mạng giữ thứ tự, watermark và giới hạn hàng đợi riêng. Cửa sổ gameplay 0,15 giây tính cả lúc yêu cầu nằm trong hàng đợi. Thao tác mới thay thế một thao tác chưa đủ điều kiện theo bộ đệm một ô của bản gốc. |
| Giữ biến thể và nhịp đã chọn trong suốt cú vung | Client đọc `attack.stage` và `attack.air` để chọn hình quạt. Tiếp đất reset chỉ số chờ nhưng vẫn vẽ cú không chiến đang thực hiện. Nhịp thiếu trong snapshot cũ mặc định là 1. |
| Một dummy phản công dùng chung | Dùng lại hitbox, thời lượng, knockback và stagger offline. Online thêm tầm phát hiện bằng tầm đánh cộng bán kính player, chọn gần nhất và phá hòa theo thứ tự vào trận. Người đã khóa được thử va chạm trước, rồi đến người khác trong hình quạt. |
| Tiếp tục vung đòn khi mục tiêu rời phiên | Xóa ID mục tiêu ngay và giữ hướng cuối cùng. Một cú vung có tối đa một lần tiếp xúc, kể cả khi player né bằng trạng thái dash. Player hành động trước dummy theo thứ tự của vòng lặp offline. |
| Hồi phục tạm thời từ 0 HP | Player và dummy trở về spawn sau 0,6 giây. Player giữ ID và các watermark của phiên. Input phát sinh trong thời gian gục được bỏ, và kết nối mới vẫn cấp ID mới. |
| Contact hợp lệ xảy ra trước parry | Máy chủ chạy bước Player trước bước Dummy. Pha active đã kết thúc ở tick tiếp xúc thì nhận sát thương. Tiếp xúc được parry vẫn dùng hết một lượt của cú vung. Giữ thông số và phản ứng gốc, với hit-stop trong offline. |
| Sự kiện đi cùng snapshot | Các mảng `combatEvents`, `counterattackEvents`, `parryEvents` và `projectileEvents` dùng chung ID, giới hạn bộ đệm và bộ lọc phiên. Mảng tùy chọn riêng giữ được cách đọc của client cũ. Client đọc HP từ snapshot và chỉ vẽ xác nhận từ sự kiện. |
| Kiểm tra đoạn bay online | Đạn ở 60 Hz vẫn có thể lướt qua sát mép hitbox giữa hai mẫu. Kiểm tra giao đoạn với vòng tròn của Dummy ở tick hiện tại, giữ thứ tự hết hạn và ra biên trước tiếp xúc. Offline giữ phép thử tại vị trí cuối như bản gốc. |
| Giữ phi kiếm sau khi chủ bị đánh bại | Phi kiếm đã tạo có vòng đời riêng. Rời phiên xóa kiếm của UUID đó. Giới hạn chung được suy ra từ số phiên và hai đợt có thể chồng trong khoảng hồi sinh. |
| Dùng cùng mốc hiển thị cho phi kiếm và impact | Nội suy các mẫu cùng ID và dùng roster của tick đang hiển thị. Client dựng vệt theo vận tốc gốc và dùng sự kiện để vẽ cả impact của kiếm trúng trước khi xuất hiện trong snapshot. |
| Cấu hình PvP toàn máy chủ, mặc định PvE | Chế độ cố định từ lúc khởi động. WebSocket subprotocol xác nhận client hiểu cách đọc PvP. UUID và quyền điều khiển vẫn gắn với socket. |
| Một tiếp xúc mỗi cú vung PvP | Hình quạt và Z lọc mục tiêu. Khoảng cách XY, ưu tiên dummy và ID player quyết định lựa chọn. Đòn hụt giữ lượt, Dash hoặc Parry bên trong hitbox dùng hết lượt. |
| Cập nhật mọi player trước melee PvP | Phòng thủ có hiệu lực nhất quán cùng tick. Dùng tick để xoay danh sách cú vung sắp theo ID. Đòn trúng gián đoạn cú vung còn chờ cùng tick. |
| Parry PvP gây stagger 0,85 giây | Dùng cấu hình riêng cho player, xóa thao tác trước đó và giữ đồng hồ cooldown. Đòn vào player dùng sát thương gốc, phản ứng ngang và vật lý Z của player. |
| Phi kiếm chọn tiếp xúc đầu tiên dọc đoạn bay | Phi kiếm gây sát thương một mục tiêu. Phi kiếm đi qua người đang dash. Phi kiếm có thể ngắt parry cận chiến và không phản xạ. |
| Player PvP hồi sinh sau bước va chạm | Giữ delay 0,6 giây, slot trong biên và ID phiên. Mục tiêu nhận sát thương trở lại từ tick kế tiếp. |
| Đo hiệu năng bằng hai tiến trình trên loopback | WebSocket thật qua đúng parser, join và rate limit. CPU phía server đo riêng khỏi generator và cùng chịu điều kiện tải của một máy. |
| Instrumentation tùy chọn và lưu mẫu có trần | Đo chi tiết qua tham số server và lấy báo cáo bằng IPC cục bộ. JSON/CSV/Markdown được ghi sau cửa sổ đo. |
| Đo RTT qua ping/pong hiện có | Giữ giao thức v1. Báo RTT, jitter snapshot và các bước server riêng. Delay mô phỏng trì hoãn JSON FIFO ở biên client. |
| Slow receiver dừng đọc socket | Dùng `ws.pause()` để quan sát bộ đệm TCP và hàng đợi gửi thực. Baseline giữ nguyên ngưỡng ngắt backlog. |
| Tách slot phiên và transport đang đóng | Giữ 64 slot, tối đa thêm 8 transport tạm trong lúc trả lỗi/close. Thu hồi player qua cleanup theo socket khi server quan sát trạng thái đóng. |
| Xét ngân sách gửi trước frame | Giữ 64 KiB cho queue đang có dữ liệu. Cho phép một frame đầy đủ khi queue rỗng. Dùng terminate theo từng socket, không lưu bản snapshot chờ. |
| Browser backoff có jitter và giới hạn | Mỗi lần chỉ có một socket và một timer thử lại. Reset khi nhận snapshot hợp lệ, ngừng khi giao thức không tương thích hoặc khi trang bị hủy. |
| Lưu ngữ cảnh callback bất thường | Giữ 32 bản ghi gần nhất khi vượt ngân sách hoặc trần catch-up, gồm fan-out, payload, queue, heap và counter lifecycle. |
| Snapshot đầy đủ compact bằng tuple JSON | Bỏ tên trường lặp trong bản ghi entity và mã hóa enum bằng chỉ số. Giữ độ chính xác, UUID và model canonical. Legacy và compact cùng tồn tại theo WebSocket subprotocol. Cache frame theo định dạng và tập sự kiện trong phạm vi một lần phát. |
| Compression chỉ dùng trong đối chiếu benchmark | Bản đo PMD giảm byte TCP nhận được, đồng thời tăng CPU, RAM và queue gửi. Cấu hình game mặc định tắt PMD. |
| Hoãn delta và quantization | Compact đạt mục tiêu bandwidth với frame tự chứa. Delta cần baseline theo phiên và phục hồi có keyframe. Quantization cần đánh giá thêm về hình ảnh và ranh giới hiển thị. [Dữ liệu đối chiếu](benchmarks/SNAPSHOT_OPTIMIZATION.md) |
| Gửi sớm input theo cạnh với giới hạn chung | Giảm chờ timer ở thao tác đầu tiên hoặc khi đổi hướng. Giữ nhịp định kỳ, FIFO action và luật nhận input cũ. |
| Đo Canvas và server trong từng miền clock | Giữ `lastProcessedSeq` cho hướng. Trace nội bộ đối chiếu action, combat event và phi kiếm bằng UUID/tick/ID, với 0 byte bổ sung trên wire. |
| Giữ dòng thời gian remote 100 ms | Các cấu hình thấp hơn giảm tuổi mẫu kèm nhiều underrun khi có spike. Chưa chọn prediction, reconciliation hay rewind. [Đối chiếu độ trễ](benchmarks/LATENCY_RESPONSIVENESS.md) |
| Giữ ưu tiên xoay theo tick trong Phase 2.5E | Parity cố định có thể thiên về một ID trong fixture. Xoay theo lượt gặp cân được fixture hai người và cần thêm quy tắc cho giao tranh nhiều người. |
| Giữ cue chiến đấu đồng bộ với timeline | Bấm sớm tại receipt cải thiện loopback cho Ground 1 trong Chrome. Lượt 50/50 vẫn trễ và cue tách riêng cần xử lý ngắt đòn, mất mẫu và trùng hình. [Kết quả fairness PvP](benchmarks/PVP_FAIRNESS_BALANCE.md) |
| Đóng băng cấu hình Phase 2 khi nghiệm thu | Dùng bộ ngưỡng cố định và lưu từng lần thử. Đưa trạng thái kỹ thuật, hạn chế fairness và bằng chứng playtest vào quyết định chuyển pha. [Nghiệm thu](PHASE_2_ACCEPTANCE.md) |
| Dùng thiết kế WQL trong thân Chương 1–2 cho Phase 3.0 | Đối chiếu UML, ERD, FR/BR và schema PostgreSQL với mã hiện tại. Lát cắt đầu gồm bảy bảng, hoãn Redis là đề xuất cho một tiến trình authoritative. Chỉ số hệ phái và các chính sách chưa đặc tả cần duyệt riêng. [Đối chiếu học thuật](design/ACADEMIC_REQUIREMENTS_ALIGNMENT.md) |
| Dùng PostgreSQL 18 và SQL trực tiếp trong Phase 3.1 | `pg` với pool giới hạn, migration checksum và advisory lock. Giữ 51 cột theo từ điển nguồn và tách quy tắc toàn vẹn bổ sung. [Nền PostgreSQL](design/POSTGRESQL_FOUNDATION.md) |
| Bật profile tạo nhân vật tường minh | `CHARACTER_PROFILE=development` áp dụng quota, chính sách tên và bộ stats tạm. Tên NFC phân biệt hoa thường theo collation hiện có. Sản phẩm cần duyệt các giá trị và hệ phái mở. [Profile](design/CHARACTER_MANAGEMENT.md) |
| Tuần tự hóa tạo nhân vật theo account | Advisory lock theo giao dịch, khóa account trước session, kiểm quota rồi ghi nhân vật và stats trên cùng connection. Unique toàn cục do PostgreSQL bảo vệ. [Giao dịch](design/CHARACTER_MANAGEMENT.md) |
| Thương lượng phiên bản JOIN có Character ID | Hai subprotocol giữ codec cũ và bắt buộc ID. Registry claim đồng thời theo account và nhân vật, cleanup đối chiếu thế hệ controller. [Giao thức](NETWORK_PROTOCOL.md) |
| Nạp và autosave X/Y qua `characters.version` | Đọc theo account với khóa hàng, ghi CAS theo character/account/map/version và coalesce theo dirty revision. Xung đột hoặc commit không rõ kết quả khóa ghi thế hệ cũ cho tới khi JOIN mới. [Thiết kế persistence](design/CHARACTER_PERSISTENCE.md) |
| Giữ entity sau khi controller mất quyền | Profile kỹ thuật 15/30/5 giây, gia hạn theo sát thương dương do server xác nhận. Rejoin nhanh dùng deadline cũ. Resume kiểm quyền qua MVCC và chỉ cấp input sau ACK mới. [Thiết kế resume](design/CHARACTER_RESUME.md) |
| Chụp vị trí cuối tại despawn | Thu hồi input trước khi freeze X/Y. Giới hạn tổng 64 owner lưu và hai job nền, ưu tiên final save trong cùng scheduler. [Thiết kế finalization](design/CHARACTER_FINALIZATION.md) |
| Recovery qua đọc hàng đã khóa | Ghi nhận riêng COMMIT được xác nhận và X/Y tương đương quan sát được. Khi không xác minh được projection, báo kết quả terminal và yêu cầu fresh JOIN đọc lại row dưới khóa. [Thiết kế recovery](design/CHARACTER_FINALIZATION.md) |
| Dùng một deadline shutdown 10 giây | Dừng gameplay trước khi drain, đóng pool trong phần ngân sách còn lại và báo số projection chưa xác nhận trước khi thoát lỗi. [Thiết kế shutdown](design/CHARACTER_FINALIZATION.md) |
| Dispatch mục đang chờ ngay khi job trả slot | Giữ ưu tiên finalization, FIFO trong từng lớp và cổng foreground. Credit thời gian retry đã đủ hạn khi finalization gặp lại `57P03`, với sàn chờ một giây và cùng ngân sách retry. [Phân tích Phase 3.5D](benchmarks/PERSISTENCE_ACCEPTANCE.md) |


## Phase 3.6D

Giữ dialog native và khôi phục focus theo nguồn mở. Áp dụng tham chiếu WCAG 2.2 AA cho giao diện DOM. Dùng cây trợ năng CDP, ảnh và kiểm thao tác bàn phím làm bằng chứng riêng. [Nghiệm thu Phase 3.6](PHASE_3_6_ACCEPTANCE.md)


## Phase 3.7A

Phase 3.7A ghi nhận rủi ro và mức chứng cứ theo từng biên. Kiểm role DB bằng catalog chỉ đọc và dùng fixture cho chính sách UI; giữ nguyên quyền, migrations và hành vi runtime trong lượt audit. [Danh mục phát hiện](security/SECURITY_FINDINGS.md)


## Phase 3.7B

Giữ mã phản hồi đăng ký để tương thích, dùng thông báo UI chung. Tách runtime DB và migrator bằng cấu hình và grant chọn cột. Quota refresh cần credential hợp lệ và rollback digest nếu bị từ chối. [Hardening](security/SECURITY_HARDENING.md)

## Phase 3.7C

Giữ các cổng gameplay và persistence hiện hành, dùng runbook tách quyền trên `ggd_dev` và cluster disposable cho workload. Ghi JSON Lines ra stderr có giới hạn, với một batch chưa xác nhận. Hạ tầng lưu tập trung vẫn thuộc phạm vi vận hành. [Kiểm thử tích hợp](security/INTEGRATED_SECURITY_TESTING.md)
