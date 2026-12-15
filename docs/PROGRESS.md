# Tiến độ

## Phase 1

- Git sạch trên nhánh `main` khi bắt đầu. Build gốc `tsc && vite build` thành công với Node.js 24.11.1 và Vite 8.3.8.
- Bản gốc chạy một người chơi, một dummy và các projectile trong trình duyệt. Chưa có server, giao thức hoặc bộ kiểm thử tự động.
- Không ghi nhận lỗi build có sẵn.

- Máy chủ WebSocket cấp ID, giữ đấu trường chung, mô phỏng di chuyển, phát snapshot và dọn người chơi khi ngắt kết nối.
- Client giữ vòng vẽ Canvas riêng, hiển thị trạng thái kết nối, nội suy người chơi từ xa và thử kết nối lại.
- Offline giữ vòng lặp chiến đấu, entity, hiệu ứng và các phím điều khiển của nguyên mẫu.
- Hoàn thành `npm run typecheck`, `npm run build` và `npm test` trên Windows. Ba bài kiểm thử bao phủ hai client đồng thời, ID riêng, đồng bộ vị trí, biên thế giới, sequence, input hết hạn, despawn, dừng máy chủ, ping/pong, payload và lưu lượng không hợp lệ.
- Đã chạy `npm run dev` và xác nhận Vite phục vụ trang cùng máy chủ WebSocket lắng nghe tại `127.0.0.1:8080`.
- Hai phiên Chrome headless độc lập ở 1000 × 650 và 720 × 900 đều vẽ hai người chơi. Kiểm tra bằng input bàn phím, pixel Canvas và dữ liệu WebSocket cho thấy hai client nhận cùng snapshot theo tick, người chơi xuất hiện lại với ID mới sau kết nối lại và biến mất khi đóng cửa sổ. Chế độ offline đã được kiểm tra hiển thị dummy, nhảy và đánh thường.

## Phase 2.1

- Xác nhận lại baseline Phase 1 trên Windows trước khi sửa mã. Typecheck, build và cả 3 bài kiểm thử đều đạt.
- Nhảy và dash dùng cùng logic di chuyển giữa offline và máy chủ. Input gửi yêu cầu một lần; snapshot v1 bổ sung độ cao và cờ dash.
- Typecheck, build và 12/12 bài kiểm thử đạt. Các bài kiểm thử tick cố định bao phủ đường cong nhảy và tiếp đất, yêu cầu nhảy lặp, khóa hướng và hồi chiêu dash, biên thế giới, input hết hạn, thứ tự yêu cầu cùng tick và tương đồng giữa hai vòng lặp. Kiểm thử WebSocket bao phủ đồng bộ, dữ liệu sai định dạng và rời đấu trường giữa dash.
- Hai phiên Chrome headless ở 1000 × 650 và 720 × 900 đều thấy người kia nhảy và dash. Snapshot theo tick khớp giữa hai phiên. Đã kiểm tra giữ phím, nhảy lặp khi đang trên không và dash sớm trong hồi chiêu.
- Chế độ offline đã được kiểm tra nhảy, dash, đánh thường, tiến trình combo, parry, projectile và dummy tự tấn công.

## Phase 2.2

- Xác nhận baseline Phase 2.1 trên Windows trước khi sửa mã. Typecheck, build và 12/12 bài kiểm thử đạt.
- Máy chủ giữ một dummy dùng chung và đồng bộ HP, pha đánh, phản hồi trúng đòn và trạng thái gục. Cú trúng cùng tick dùng một HP theo thứ tự vào thế giới. Kết nối mới nhận trạng thái hiện tại.
- Typecheck, build và 22/22 bài kiểm thử đạt. Kiểm thử tick cố định bao phủ thời điểm và góc đánh, khoảng cách và Z, hồi chiêu theo recovery, đòn lặp, dash cancel, trúng đồng thời, kết liễu, reset, rời phiên và tương thích offline. Kiểm thử WebSocket kiểm tra HP theo tick, yêu cầu sai schema, sự kiện hit và kết nối lại.
- Hai phiên Chrome headless ở 1000 × 650 và 720 × 900 đều vẽ cùng dummy. Mỗi người đánh trúng một lần, sau đó hai người cùng đánh. Hai phiên hiển thị cùng các mức HP và vẽ vùng chém cùng số sát thương. Đã thử bấm liên tục, đánh hướng người chơi khác, nhảy, dash, đóng phiên và mở phiên mới thấy HP hiện tại.
- Kiểm tra trình duyệt offline đã thấy nhảy, dash, đánh thường, tiến trình combo, parry, projectile và dummy tự tấn công.

## Phase 2.3A

- Baseline Phase 2.2 trên Windows đạt typecheck, build và 22/22 bài kiểm thử. Sau triển khai, typecheck, build và 30/30 bài kiểm thử đạt.
- Mô phỏng cố định bao phủ mục tiêu ngoài tầm, gần nhất và bằng khoảng cách, khóa hướng, các pha đánh và hồi chiêu, dash, Z, sát thương một lần, gián đoạn đòn, gục/hồi phục, ngắt kết nối trong startup và active, cùng người khác bước vào hình quạt.
- Kiểm thử WebSocket xác nhận hai client nhận cùng pha và HP ở cùng tick, với sự kiện của dummy sau khi trúng. Phiên mới nhận HP hiện tại và phiên kết nối lại nhận ID mới. Hai trường hợp đều bỏ qua hiệu ứng cũ.
- Hai phiên Chrome headless ở 1000 × 650 và 720 × 900 đã vẽ cùng dummy, ba pha phản công, số sát thương và hit reaction. A nhận sát thương. B né bằng dash, sau đó nhận sát thương, gục, hồi phục và kết nối lại. Đòn kết liễu xóa pha đánh của dummy và cả hai phiên thấy dummy trở lại với cùng ID.
- Chế độ offline trong Chrome vẫn hiển thị nhảy, dash, combo, parry, projectile và pha đánh của dummy.

## Phase 2.3B

- Baseline Phase 2.3A đạt typecheck, build và 30/30 bài kiểm thử. Sau triển khai, typecheck, build và 41/41 bài kiểm thử đạt.
- Kiểm thử tick cố định xác nhận cả sáu nhịp có sát thương, hitbox và hiệu ứng dọc theo định nghĩa gốc. Đã bao phủ đòn hụt, kết thúc nhịp ba, reset do chờ, đệm đúng lúc, trùng ID, yêu cầu hết hạn, burst, tiếp đất, Jump/Dash cancel và dummy ngắt chuỗi. Hai người đánh cùng tick ở các nhịp khác nhau cập nhật một thanh HP theo thứ tự vào trận.
- Hai phiên Chrome headless 1000 × 650 và 720 × 900 đều thấy ba nhịp đất và ba nhịp trên không của nhau. Chuỗi đất của A trúng 15, 20, 35 HP và đưa dummy từ 100 xuống 85, 65, 30. Cả hai phiên nhận cùng snapshot khi hai người ở hai nhịp khác nhau, đợt bấm sớm không vượt recovery và nhịp về 1 sau cửa sổ chờ. Nhảy, dash, dummy ngắt đòn, gục, hồi phục và vào lại phiên đã được thử trong trình duyệt.
- Trình duyệt offline đã chạy đủ ba nhịp đất, parry và projectile. Kiểm thử tick đối chiếu cả hai vòng lặp về vị trí, pha đánh, độ cao và reset. Kiểm thử aerial slam xác nhận snapshot chứa thời gian vòng sóng.

## Phase 2.3C

- Baseline Phase 2.3B đạt typecheck, build và 41/41 bài kiểm thử. Sau triển khai, typecheck, build và 52/52 bài kiểm thử đạt.
- Kiểm thử tick xác nhận kích hoạt và hết hạn cùng tick tiếp xúc, đòn hụt, cooldown, recovery, nhảy/dash, nối và hủy combo, xung đột trong bộ đệm, hai người cùng phòng thủ, giới hạn một tiếp xúc và reset khi gục. Kiểm thử WebSocket xác nhận hai client nhận cùng HP, sự kiện và phản ứng; người vào sau hoặc kết nối lại không phát lại sự kiện cũ.
- Hai phiên Chrome headless 1000 × 650 và 720 × 900 đã dùng E và chuột phải để parry thành công. Cả hai client vẽ vòng phòng thủ và dòng xác nhận, HP giữ ở 100 cho lần đỡ thành công. Bấm sớm và sau tiếp xúc đều mất 20 HP. Cũng đã kiểm tra bấm liên tục, hủy pha thu đòn, Jump/Dash, gục, hồi sinh và ngắt kết nối khi đang active.
- Với relay áp dụng uplink 140–148 ms và giữ thứ tự tin nhắn, bấm tại cùng mốc startup tới máy chủ sau tiếp xúc và mất 20 HP. Thử nghiệm mô phỏng một chiều trên máy local, không thay đổi cửa sổ parry.
- Offline trong Chrome đã kiểm tra vòng xanh/đỏ, đánh thường và projectile. Kiểm thử tick riêng xác nhận parry offline vẫn dùng hit-stop 0,065 giây và projectile vẫn gây sát thương theo stagger.

## Phase 2.4A

- Baseline Phase 2.3C đạt typecheck, build và 52/52 bài kiểm thử. Sau triển khai, typecheck, build và 64/64 bài kiểm thử đạt.
- Kiểm thử tick bao phủ thời điểm phóng, hướng, cooldown, ID/owner, thời gian sống, va chạm sượt mép, sát thương stagger, thứ tự melee và projectile, gục/hồi sinh và dọn kiếm khi rời phiên. Kiểm thử WebSocket xác nhận hai client cùng nhận state và impact. Ở cấu hình test 10 Hz, một volley gần dummy gây ba hit trong tick sinh và client nhận cả ba sự kiện mà không có phi kiếm sống trong snapshot.
- Hai phiên Chrome headless 1000 × 650 và 720 × 900 cùng dùng phím 2 và vẽ sáu kiếm, vệt sáng, vòng impact và số sát thương. Hai kiếm khác owner gây 14 HP mỗi đòn, đưa dummy từ 100 xuống 72. Đã thấy kiếm đi xuyên người chơi, đòn hụt hết hạn trong biên, dọn đạn khi chủ đóng phiên và client mới nhận HP 72 mà không phát lại hit.
- Chrome đã kiểm tra combo đất, parry cận chiến và phi kiếm offline. Kiểm thử riêng giữ nguyên vệt sáng, sát thương và hit-stop 0,025 giây offline.
- Một snapshot mẫu có 64 player và 192 phi kiếm thật sau khi đồng thời thi triển là 45.728 byte JSON. Khi nhân bản danh sách lên 384 phi kiếm để đo riêng kích thước, payload mẫu là 77.335 byte, chưa tính sự kiện. Đây là số đo kích thước mẫu, không phải kiểm thử tải mạng hoặc công suất 64 phiên.

## Phase 2.4B

- Baseline Phase 2.4A đạt typecheck, build và 64/64 bài kiểm thử. Sau triển khai, `npm run typecheck`, `npm run build` và `npm run test` đạt 80/80 trên Windows với Node.js 24.11.1. Chạy thử entry point máy chủ xác nhận bỏ `GAME_MODE` dùng PvE, `pvp` dùng PvP và giá trị sai dừng khởi động.
- 15 bài kiểm thử mô phỏng mới bao phủ hai chế độ, sáu nhịp combo, trạng thái phòng thủ, thứ tự cùng tick, nhiều mục tiêu, va chạm đoạn bay, gục, hồi sinh, rời phiên và trần 128 sự kiện. Một bài WebSocket mới dùng ba phiên quan sát để đối chiếu melee, parry, phi kiếm và HP theo cùng tick. Bài này cũng kiểm tra từ chối client cũ trong PvP, trường mode và ID giả, sát thương/nhịp do client gửi, action trùng, vào sau và kết nối lại. Bộ test hồi quy PvE và offline vẫn đạt.
- Hai phiên Chrome headless 1000 × 650 và 720 × 900 xác nhận PvE giữ B ở 100 HP sau chém và phi kiếm. PvP hiển thị đúng chế độ và cả A lẫn B đánh đối phương từ 100 xuống 85 HP, với snapshot khớp theo tick. Parry hai chiều giữ HP ở 85 và hiện xác nhận trên Canvas.
- Trong các kịch bản Chrome cần vị trí chính xác, harness đặt XY/Z trước khi gửi phím và chuột thật. Combo đất đưa B từ 100 xuống 85, 65, 30. Combo trên không đưa B từ 100 xuống 82, 58, 13. Dash cận chiến và nhảy đủ cao giữ B ở 13. Một phi kiếm kết liễu B từ 13 xuống 0 trong lúc parry, sau đó B hồi sinh với 100 HP. A giữ 85 HP. Dummy trong PvP giảm 100 xuống 85. Tự kết nối lại xóa ID cũ và cấp ID mới với 100 HP. Offline vẽ pha đánh và nhảy, phi kiếm gây 14 HP lên dummy khi không mở socket game.
- Phiên Chrome thứ ba 900 × 700 xác nhận khi A vung vào hai người, B gần hơn giảm 100 xuống 85 HP và C giữ 100 HP. Khi B dash, cả ba phiên thấy B và A giữ 85 HP. C giảm từ 100 xuống 86 ở lần quan sát một phi kiếm trúng và xuống 58 ở lần cả ba phi kiếm trúng.
- Đo mô phỏng cục bộ với 64 player và hai bộ phi kiếm tổng hợp, sau 200 tick làm nóng và 1.000 mẫu mỗi bộ. 192 phi kiếm cho payload 37.201 byte và p95 bước mô phỏng 1,27 ms. 384 phi kiếm cho 62.839 byte và p95 2,88 ms. Mẫu không có sự kiện, mã hóa diễn ra ngoài phép đo thời gian, vị trí phi kiếm được đặt trước tick và không có socket. Số liệu mô tả workload này. Kiểm tra tải 64 phiên thật thuộc Phase 2.5.

## Phase 2.5A

- Xác nhận baseline Phase 2.4B đạt typecheck, build và 80/80 bài kiểm thử. Sau triển khai, typecheck, build và 88/88 đạt. Phase 2.5A thêm metrics tùy chọn, bảy kịch bản dùng socket thật, suite fairness mô phỏng riêng, đo RTT/jitter, delay ứng dụng FIFO và xuất JSON/CSV/Markdown.
- Đã sửa shutdown để đợi socket close và cleanup phiên trước khi `close()` hoàn tất. Giữ rate limit, WebSocket v1, tần số mô phỏng/snapshot, PvE/PvP, nội suy và luật chiến đấu.
- Đã phủ 35 tổ hợp kịch bản/số client bằng các lượt ngắn. Các lượt 64 socket đo thấy chi phí fan-out cao hơn tạo và mã hóa snapshot. Lượt slow 30 giây ghi queue cực đại 77.703 byte và một ngắt vì backlog. Các client còn lại tiếp tục nhận snapshot. Hai lượt soak churn 64 client đo 300 giây mỗi lượt. Lượt đầu ghi hai lần join nhận `SERVER_FULL`. Lượt sau phục hồi cả ba lần từ chối bằng retry có giới hạn, đạt 300 lượt join và dọn sạch tài nguyên. [Số liệu và giới hạn đo](benchmarks/BASELINE.md)

## Phase 2.5B

- Baseline 88/88 kiểm thử đạt. Sau triển khai, typecheck, build và 92/92 kiểm thử đạt. Bổ sung hồi quy trần slot/transport, timeout join, heartbeat, ngân sách frame và backoff trên clock mô phỏng.
- Dùng một đường cleanup khi socket đóng, giữ trần 64 slot và thêm trần 72 transport tạm. Tách lỗi đầy slot khỏi lỗi giao thức. Browser dùng backoff có jitter. Không đổi schema snapshot hoặc luật gameplay.
- Đối chiếu WebSocket thật với tối đa 16 socket dừng đọc trong nhóm 64 client. Dữ liệu mới tách nhóm khỏe, slot release, backlog dự kiến và ngữ cảnh tick bất thường. [Báo cáo Phase 2.5B](benchmarks/NETWORK_STABILITY.md)
- Hai lượt soak 64 client, mỗi lượt 300 giây, giữ khoảng 60/20 Hz và dọn sạch tài nguyên. Lượt chuẩn ghi 300 lần join. Khi thêm tám socket pause, server ngắt đúng tám socket vì backlog, ghi tổng 308 lần join và không mất kết nối ngoài kế hoạch ở nhóm khỏe.
- Phép đối chiếu reconnect sớm cùng tải PvP 64 client ghi 64 lần `SERVER_FULL` ở bản trước và 0 ở bản sau. Bản sau thu hồi 64 slot trước callback close. Các lượt churn ngắn và soak đều tách số liệu retry khỏi mất kết nối ngoài kế hoạch.

## Phase 2.5C

- Codec JSON compact thương lượng qua WebSocket subprotocol. Client legacy và compact nhận snapshot đầy đủ từ cùng world. Decode giữ giá trị canonical và dùng lại pipeline nội suy, CombatFeedback và Canvas.
- Baseline mới và hai lượt PvP 64 client compact ghi giảm 38,1% payload ứng dụng, giữ gần 60/20 Hz và full tick p95 dưới 7 ms. Compression giảm thêm byte TCP với CPU và RSS tăng. Cấu hình mặc định dùng compact khi client hỗ trợ và tắt compression.
- Soak compact 300 giây ở 64 client với churn và tám socket pause ghi 308 lượt join, tám ngắt backlog, 0 ngắt ngoài kế hoạch ở nhóm khỏe và một tick 16,97 ms. Đã kiểm tra ba kích thước cửa sổ Chrome với PvP hỗn hợp, PvE compact và luyện tập offline. [Audit, đối chiếu và giới hạn](benchmarks/SNAPSHOT_OPTIMIZATION.md)

## Phase 2.5D

- Bổ sung gửi sớm input trên cạnh đổi hướng hoặc action với một hạn dùng chung. Đối chứng Chrome +50/50 ms mỗi chiều giảm p50 phím đến Canvas từ 182,2 xuống 165,8 ms. Giữ timeline remote 100 ms.
- Trace hữu hạn ghi nhận thực thi action, melee/parry và ba phi kiếm từ một cast. Legacy/compact dùng cùng wire schema và acknowledgement hướng cũ. Quét parry 14.976 trial và thử phím E theo telegraph trên Chrome cho thấy cửa sổ nhập dịch theo latency.
- Baseline 97/97 test, bản mới 102/102, build và typecheck đạt. Chrome mixed/legacy, PvE, PvP và offline đã kiểm tra. Hai lượt 64 PvP với tám socket pause ngắt đúng tám socket mỗi lượt và giữ nhóm khỏe. [Đo độ trễ và lệnh tái lập](benchmarks/LATENCY_RESPONSIVENESS.md)

## Phase 2.5E

- Đối chiếu 400 fixture thứ tự/arrival, 54 combo, 100 duel WebSocket gồm tải nền 8/32/64 client, và 51.968 lượt parry xác định. Parity cố định ưu tiên một ID trong fixture. Đổi uplink đảo kết quả duel có lịch gửi cùng lúc.
- Chrome đo riêng mốc startup snapshot, receipt và Canvas. Cue ở receipt giúp Ground 1 loopback, còn tải 50/50 chưa cho kết quả tương tự. Runtime giữ timeline, luật chiến đấu, giao thức và thông số sản phẩm. [Báo cáo và lệnh tái lập](benchmarks/PVP_FAIRNESS_BALANCE.md)
- Typecheck, build và 107/107 test đạt. Hai lượt 64 client đo 20 giây giữ gần 60/20 Hz. Slow receiver chỉ ngắt socket dừng đọc.

## Phase 2.5F

Đo tải với compact mặc định, chạy hồi quy WebSocket và Chrome, kiểm tra giới hạn transport, ownership và cleanup. Soak, ma trận, stress và các cổng có trạng thái riêng trong [báo cáo nghiệm thu](PHASE_2_ACCEPTANCE.md). [Technical debt](TECHNICAL_DEBT.md) · [Protocol playtest](PLAYTEST_PROTOCOL.md)

## Phase 3.0

Đã đối chiếu trực tiếp thiết kế WQL ở Chương 1–2 với hiện trạng mã, lưu 139 mã FR/BR, UML/ERD liên quan và từ điển 55 bảng. Đã rà soát lát cắt bảy bảng PostgreSQL, quyền điều khiển nhân vật và vai trò Redis. Typecheck và 110/110 test baseline đạt. [Tài liệu bàn giao và quyết định còn mở](PHASE_3_HANDOFF.md)

## Phase 3.1

Đã triển khai PostgreSQL foundation độc lập với runtime. PostgreSQL 18.6, backup/restore dùng DB riêng, 110 test baseline và benchmark smoke đều đạt. [Kết quả và thao tác tái lập](design/POSTGRESQL_FOUNDATION.md)

## Phase 3.2

Đã triển khai đăng ký, login, JWT access token, refresh rotation, logout và guard HTTP kiểm phiên PostgreSQL. Typecheck, build, 116 kiểm thử thông thường và 14 kiểm thử PostgreSQL đạt trên Windows. Đã đo HTTP auth đồng thời với 8 và 64 khách WebSocket trong sáu kịch bản. [Hợp đồng HTTP](design/AUTHENTICATION_API.md) · [Kết quả Phase 3.2](benchmarks/AUTHENTICATION.md)

## Phase 3.3

Đã nối JWT và phiên PostgreSQL vào admission WebSocket, có ACK snapshot, renewal in-band, callback logout sau commit và lease kiểm phiên theo batch. Gameplay xác thực bind một controller tạm mỗi account. Reconnect xác thực lại và nhận Player mới cùng snapshot hiện tại. Kiểm thử PostgreSQL đạt 24/24, Chrome HTTPS/WSS đạt và soak 64 client trong 300 giây hoàn tất với 505 lần renewal. [Thiết kế, chính sách và ranh giới Phase 3.4](design/AUTHENTICATED_WEBSOCKET.md) · [Bằng chứng kiểm thử](benchmarks/AUTHENTICATED_WEBSOCKET.md)

## Phase 3.4

Đã kiểm tra PostgreSQL 18.6 local, sáu migration và 51 cột nghiệp vụ. Character API truy vấn theo account, tạo nguyên tử nhân vật cùng stats và kiểm quota đồng thời. WebSocket yêu cầu Character ID, kiểm owner trước spawn và giữ binding qua renewal. Chrome headless đã thử tạo, chọn, chiến đấu, renew, logout, restart, JOIN lại và mở offline. Profile tạo nhân vật vẫn cần bật tường minh cho dev. [Thiết kế](design/CHARACTER_MANAGEMENT.md) · [Bằng chứng](benchmarks/CHARACTER_MANAGEMENT.md)

## Phase 3.5A

JOIN xác thực nạp X/Y hợp lệ trước snapshot đầu. Scheduler gom tọa độ dirty, giới hạn hai job và lưu qua CAS `characters.version`. Xung đột hoặc commit không rõ kết quả khóa ghi cho thế hệ hiện tại. Reconnect trong khi lượt ghi cũ còn chạy được thử lại sau khi finalization hoàn tất. [Thiết kế](design/CHARACTER_PERSISTENCE.md) · [Kiểm thử và hiệu năng](benchmarks/CHARACTER_PERSISTENCE.md)

## Phase 3.5B

Tách transport, controller, world entity và persistence owner. Entity mất controller tiếp tục nhận và gây sát thương theo luật combat hiện tại. JOIN cùng account xác minh lại quyền và reserve thế hệ controller mới, giữ UUID và state nếu còn hạn. Benchmark và kiểm thử dùng cả đường resume và fresh load sau expiry/restart. [Thiết kế](design/CHARACTER_RESUME.md) · [Bằng chứng](benchmarks/CHARACTER_RESUME.md)

## Phase 3.5C

Đã triển khai final save X/Y tại despawn, fence theo owner và version, đọc recovery khi COMMIT mất xác nhận, shutdown theo deadline và nạp checkpoint đã commit sau restart. Chrome và các ca lỗi dùng schema riêng trong PostgreSQL test. Giới hạn BR58 sau khi entity rời mô phỏng và kết quả của từng workload được ghi trong báo cáo. [Thiết kế](design/CHARACTER_FINALIZATION.md) · [Bằng chứng](benchmarks/CHARACTER_FINALIZATION.md)

## Phase 3.5D

Tái lập các cổng trượt của 3.5C trong source export cô lập. Trace phân biệt backlog do nhịp poll của autosave và retry finalization cộng lại thời gian đã đợi foreground. Scheduler lấp slot vừa giải phóng và điều chỉnh hẹp khoảng chờ sau lỗi `57P03`. Hai cổng đạt trong ba lượt chạy lại. Kiểm PostgreSQL thật ở cả hai phía COMMIT, cùng 64 owner finalizing và barrier JOIN. Soak chạy lại 64 client đủ 1.800 giây, đạt và xác nhận 64/64 projection khi shutdown. Trạng thái **LOCALLY ACCEPTED** trong phạm vi loopback. [Báo cáo và ledger](benchmarks/PERSISTENCE_ACCEPTANCE.md) · [Nghiệm thu Phase 3.5](PHASE_3_5_ACCEPTANCE.md)

## Phase 3.6A

Đã triển khai Welcome, Login, Register và sảnh tài khoản bằng TypeScript, DOM và CSS. Chrome với PostgreSQL cô lập xác minh login, reload, đăng xuất và thu hồi, rate limit, lỗi backend, offline và guest. Typecheck, Vite build, 148 test thường, 52 mục PostgreSQL/WebSocket và compact PvP 8 client trong 60 giây đạt. Trạng thái **LOCALLY ACCEPTED** cho Phase 3.6A. [Hệ thống UI](design/UI_DESIGN_SYSTEM.md) · [Bằng chứng và lệnh tái lập](design/AUTHENTICATION_UI.md)

## Phase 3.6B

Đã bổ sung roster theo tài khoản, chi tiết thuộc tính gốc, preview SVG, danh mục hệ phái và cảnh giới, và form tạo nhân vật dùng chung chính sách Unicode. Chrome kiểm đối soát kết quả tạo, tranh quota giữa hai phiên và chuyển tài khoản với fixture PostgreSQL cô lập. Typecheck, build, 162 test thường, 52 mục PostgreSQL/WebSocket và compact PvP 25/25 cổng đều đạt. Trạng thái **LOCALLY ACCEPTED**. Handoff ID nhân vật đã xác minh phục vụ Phase 3.6C. [Giao diện nhân vật, bằng chứng và lệnh tái lập](design/CHARACTER_UI.md)

## Phase 3.6C

Tích hợp nút vào thế giới từ roster thật, loading theo AUTH/JOIN/snapshot ACK, HUD kết nối, trình đơn Escape, reconnect và lối về roster hoặc đăng xuất. Chrome xác nhận cùng UUID khi resume, fresh sau retention và dọn tài nguyên sau khi rời. Typecheck, Vite build, 176 test thường, 52 mục PostgreSQL/WebSocket và compact PvP 8/64 client đều đạt. Trạng thái **LOCALLY ACCEPTED**. [Vào thế giới](design/WORLD_ADMISSION_UI.md) · [Kết nối và bằng chứng](design/CONNECTION_UX.md)

## Giới hạn

Thế giới online nằm trong RAM, giới hạn 64 phiên và cho phép người chơi đi xuyên qua nhau. Dummy, phi kiếm, HP, hiệu ứng xác nhận và người chơi từ xa hiển thị trễ khoảng 100 ms ở cấu hình mặc định. Kiếm tồn tại giữa hai snapshot có thể chỉ hiện vòng impact và số sát thương. Hai đòn PvP cùng tick chịu quy tắc ưu tiên xoay. Lượt tiếp xúc tại nơi đông người, stagger Parry và khả năng né phi kiếm cần kiểm thử cân bằng dưới độ trễ thật. Baseline hiện đo loopback và delay JSON mô phỏng. Máy chủ chưa dùng prediction, rollback hoặc kiểm thử tải production.

Xem [lộ trình Phase 2.5](ROADMAP.md) cho kiểm thử chiến đấu và tối ưu mạng.


## Phase 3.6D

Kết quả xác minh và trạng thái chốt Phase 3.6D được ghi trong [Nghiệm thu Phase 3.6](PHASE_3_6_ACCEPTANCE.md).


## Phase 3.7A

Đã hoàn thành audit source/cấu hình local, STRIDE và danh mục phát hiện. Baseline qua 176 test thường, 52 mục PostgreSQL/WebSocket, typecheck và build. npm audit ghi 0 advisory. Chrome kiểm thông báo world admission tổng hợp và expiry/login thật. [Báo cáo Phase 3.7A](security/SECURITY_AUDIT.md)


## Phase 3.7B

Xem kết quả quyền runtime, browser, dependency audit và compact PvP tại [báo cáo Phase 3.7B](security/SECURITY_HARDENING.md). Chuyển thông tin xác thực ggd_dev cần quản trị viên thực hiện.

## Phase 3.7C

**CONDITIONALLY ACCEPTED** ngày 12/12/2026. Ma trận 18/18, soak 64 client 1.800,018 giây đạt 29/29, Chrome/Edge qua luồng HTTPS/WSS và hai mã lỗi admission thật. Role `ggd_dev`, policy staging và lưu audit tập trung còn mở. [Báo cáo tích hợp](security/INTEGRATED_SECURITY_TESTING.md)

## Phase 4.1 + Phase 5.1A · Bích Lâm

- Đã nối admission Kiếm Tu với bản đồ, chiến đấu PvE, tài nguyên MP, EXP ghi PostgreSQL, camera và HUD. Có lối Đấu trường và lối Bích Lâm từ danh sách. Khách tham quan giữ checkpoint Đấu trường.
- Typecheck và build đạt. Hồi quy tổng đạt 187/187, PostgreSQL đạt 57/57.
- PostgreSQL fixture kiểm nâng cấp 006 → 007 với nhân vật có sẵn, rollback reward, idempotency khi thử lại commit và ghi đồng thời với autosave. `ggd_dev` hiện có 001–006, chờ danh tính migration hợp lệ trước khi ghi 007. Phase 3 tiếp tục **CONDITIONALLY ACCEPTED**.
- Chạy Chrome headless thật với PostgreSQL fixture. Hai lần đầu dừng do selector fixture dùng tên màn hình/nút sai. Kết quả và ảnh các lượt được lưu dưới `benchmarks/results/rpg-world/browser/`. Lượt đạt ghi nhận cấp 2, 5/60 EXP, resume cùng ID và vào mới từ danh sách.
- Hai hồi quy loopback 8 và 64 client đạt kiểm tra tách bản đồ, hoạt động input, cùng entity khi resume và phần thưởng DB duy nhất. Báo cáo dưới `benchmarks/results/rpg-world/multiplayer/`. [Cách chạy và giới hạn](design/RPG_WORLD_FOUNDATION.md)

## Phase 4.2 + Phase 5.2 · Nhiệm vụ và tương tác

- Mộc Linh mở chuỗi ba nhiệm vụ. Trạm dẫn đường và Linh Đài cập nhật mục tiêu qua tương tác server. HUD có lời nhắc F, theo dõi tiến độ, bản đồ nhỏ và nhật ký J.
- Migration 008 thêm tiến độ nhiệm vụ theo nhân vật. Sổ EXP hiện có xác nhận UUID đời quái và UUID hoàn thành nhiệm vụ. Ghi EXP và cập nhật hoàn thành dùng cùng giao dịch.
- Chrome headless đi qua toàn bộ chuỗi, kiểm input trong đối thoại, reconnect tại Q002 1/3, yêu cầu trả lặp, khởi động lại backend và vào lại. PostgreSQL fixture có ba phần thưởng nhiệm vụ, ba phần thưởng Linh Thú, cấp 5 và 75 EXP dư.
- Typecheck, build, 191/191 test thường và 63/63 test DB/WebSocket đạt. Các lượt loopback 2, 8 và 64 client chạy 15,08–15,11 giây sau admission, đạt kiểm hồi quy resume và hai nhật ký độc lập, với 0 đóng ngoài dự kiến.
- Lượt fixture SQL đầu tiên bị `DB_BUSY` vì dồn ba giao dịch nền vào một pool có hai suất. Ca tranh chấp sau đó dùng hai pool fixture để đồng thời kiểm khóa dòng mà vẫn giữ cấu hình runtime. [Cách chạy và bằng chứng](design/QUEST_WORLD_INTERACTION.md)

## Accelerated Package 03 · Chiến lợi phẩm và trang bị

- Đã nối đòn kết liễu Linh Thú với loot riêng, nhặt vật phẩm và Linh Thạch, nhận hành trang một lần, đổi ô, trang bị và dùng đan. Chỉ số công, thủ và linh lực hiệu dụng áp dụng trên server ở Bích Lâm.
- Migration 009 thêm kho đồ, ví, sổ loot và biên nhận thao tác. Loot đi cùng giao dịch cấp EXP quái. Scope nhân vật và khóa dòng dùng chung với tiến trình, còn vị trí vẫn ghi CAS riêng.
- Chrome headless kiểm loot trên mặt đất, túi 30 ô, linh lực đã tiêu rồi hồi bằng đan, công 12 → 17, tháo/lắp, resume, vào mới và backend restart. PostgreSQL đối chiếu ví, vật phẩm, kiếm đang đeo và một biên nhận dùng đan. [Chi tiết](design/LOOT_INVENTORY_EQUIPMENT.md)
- Typecheck/build, 194/194 test thường, 68/68 DB/WebSocket đạt. Các lượt 2/8/64 client chạy 15,079–15,101 giây, qua kiểm chủ loot, nhặt đồng thời và resume, với 0 lỗi frame và 0 ngắt ngoài dự kiến.

## Accelerated Package 03B · Cửa hàng Mộc Linh

- Hoàn thành vòng hạ Linh Thú, nhặt Linh Thạch, mua đan, dùng đan và trang bị. Biên nhận trên schema 009 cho phép phục hồi lượt mua sau mất phản hồi, reconnect và khởi động lại backend. Ví, túi và biên nhận được đối chiếu bằng SQL trên fixture.
- Typecheck/build đạt, 196/196 test thường và 74/74 DB/WebSocket đạt. Chrome headless và loopback 2/8/64 client đạt. Phase 3 vẫn **CONDITIONALLY ACCEPTED** với các hạng mục 3.7D còn mở. [Báo cáo và lệnh tái lập](design/NPC_SHOP_ECONOMY.md)

## Accelerated Package 04 · Tu luyện và cảnh giới

- Tu luyện tại Linh Đài sau Q003, ba cảnh giới chín tầng, hai lần đột phá và sáu mốc kinh mạch. PostgreSQL ghi cảnh giới, trừ ví/vật liệu và ghi biên nhận cùng giao dịch trên schema 009.
- Typecheck/build, 199/199 test thường và 80/80 DB/WebSocket đạt. Chrome đi qua Q001–Q003, thu thập trong gameplay, lên Luyện Khí 2, khôi phục biên nhận sau mất phản hồi và xác minh trạng thái sau restart. Phase 3 giữ **CONDITIONALLY ACCEPTED** với các hạng mục 3.7D đang mở. [Báo cáo và bằng chứng](design/CULTIVATION_REALM_PROGRESSION.md)
- Các lượt loopback 2/8/64 client chạy khoảng 30 giây, có kiểm tu luyện trong lúc các socket gửi input. Cả ba lượt có 0 lỗi frame và 0 ngắt ngoài dự kiến.

## Accelerated Package 05 · Ba hệ phái

- Profile tạo nhân vật cho cả ba hệ phái, đạn phép và sát thương vùng của Pháp Tu, Trận Ấn và trận phòng hộ cá nhân của Trận Sư. Kiếm Tu giữ cách thi triển Tam Kiếm Trận và combo. Migration 010 thêm hai mã vũ khí hành trang trên fixture.
- Chrome xác nhận cả ba hệ phái chiến đấu, kiếm EXP/loot, trang bị, giao tiếp với shop, tu luyện và giữ tiến trình sau reconnect. Phase 3 tiếp tục **CONDITIONALLY ACCEPTED**. [Bằng chứng và lệnh tái lập](design/CHARACTER_CLASSES_COMBAT.md)
- Typecheck/build, 207/207 test thường và 82/82 PostgreSQL/WebSocket đạt. Lượt mixed 64 client sau sửa lỗi snapshot đạt 60,011 giây với 0 lỗi frame và 0 ngắt ngoài dự kiến.

## Package 06 · 15/12/2026

Khu an toàn, cổng hai chiều, di tích và boss đã tích hợp vào client Canvas và backend authoritative. Migration 011 chỉ được áp dụng trong fixture cô lập. Bài tải 64 client chạy 120,006 giây với 153.600 snapshots, p95/p99 4,51/5,45 ms. Phase 3 tiếp tục **CONDITIONALLY ACCEPTED**.

[Kiểm chứng và giới hạn](design/WORLD_EXPANSION_BOSS_SYSTEM.md)
