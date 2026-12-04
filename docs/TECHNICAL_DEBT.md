# GGD · Technical debt cuối Phase 2

| Mục và subsystem | Mức | Bằng chứng hoặc cách tái lập | Giảm thiểu hiện tại | Việc tiếp theo | Chặn Phase 3 |
| --- | --- | --- | --- | --- | --- |
| Ưu tiên PvP theo parity và ID | Cao với ranked | Đòn lethal cùng tick, giữ parity rồi đổi UUID trong `benchmark:balance` | Luật deterministic, thử đối xứng hai vai | Đo candidate xoay theo encounter với 3–4 người và kiểm tra replay | Có thể tách khỏi thiết kế danh tính. Có trước ranked |
| Lợi thế uplink | Cao với PvP | Duel bất đối xứng, đổi uplink và giữ cùng mục tiêu | Input gửi sớm có giới hạn, cùng luật authoritative | Đặt chính sách bounded lag compensation dựa trên telemetry | Cần trước cam kết PvP WAN công bằng |
| Cue và reactive Parry | Cao với PvP | Phase 2.5E Chrome Ground 1 và margin từ Canvas | Người chơi có thể đoán trước, cửa sổ giữ nguyên | Thử early cue, audit tín hiệu giả và xác nhận với người chơi | Tách khỏi thiết kế auth |
| Spawn pressure, stagger do nhiều người | Vừa | Respawn loại khỏi hit trong tick hồi sinh, bài tiếp theo ở spawn có attacker và input Dash mới | Giữ tick bảo vệ hiện có và phương án né hợp lệ | Đo tỷ lệ thoát spawn, thời gian mất điều khiển và candidate chống giữ spawn | Tách khỏi thiết kế auth |
| Prediction và reconciliation | Vừa | Canvas loopback và delay nhân tạo trong `benchmark:responsiveness` | Buffer 100 ms và server authoritative cho combat | Thiết kế prototype movement kèm sai số/correction, thận trọng với hit và dash | Tách khỏi thiết kế auth |
| Combat event overflow | Vừa | PvP test ép hơn 128 event và burst WebSocket. HP authoritative, feedback cũ có thể bị loại | Queue cố định, dùng snapshot đầy đủ để cập nhật HP | Đo loại event mất và chọn ưu tiên trình bày theo playtest | Chỉ chặn nếu tác động authoritative hoặc vi phạm cổng tải |
| Tick bất thường | Vừa hoặc cao nếu vượt cổng | Xem callback, fan-out, queue và scheduling trong raw Phase 2.5F với đối chiếu Phase 2.5B | Ring chẩn đoán và giới hạn workload | Tái lập riêng, đo CPU, scheduling và GC tại cùng callback | Theo [cổng tải](PHASE_2_ACCEPTANCE.md) |
| RSS và heap capacity tăng theo bậc trong soak | Vừa | Soak A và B 1.800 giây, RSS worker từ khoảng 75 MiB đến khoảng 180 MiB, cùng lúc `heapTotal` tăng. `heapUsed` dao động | Các bộ đếm tài nguyên gameplay được dọn sạch và frame queue hữu hạn trong các lượt đo | Thu dấu heap sau GC và thực hiện soak C 7.200 giây trên host tách tải để đánh giá phần giữ lại | Theo bằng chứng resource safety của lượt dài hơn |
| WAN, multi-hour, playtest | Cao trước public/competitive | LAN/WAN thật, soak C 7.200 giây và phiên người thật cần bằng chứng riêng | Loopback, delay ứng dụng, soak A/B và fixture có phạm vi rõ | Chạy trên topology mục tiêu, nhìn xu hướng tài nguyên dài hạn, thu phiếu P1–P4 | Theo cổng Phase 2 và mục tiêu phát hành |

Xem [fairness Phase 2.5E](benchmarks/PVP_FAIRNESS_BALANCE.md), [đo cuối Phase 2](benchmarks/FINAL_STRESS_TEST.md) và [protocol playtest](PLAYTEST_PROTOCOL.md).
