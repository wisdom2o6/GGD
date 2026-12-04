# GGD · Protocol playtest người thật

**Trạng thái: NOT TESTED.** Chưa có phiên người thật được thực hiện trong Phase 2.5F. Dùng 2–4 người, nhãn ẩn danh P1–P4, khoảng 25 phút mỗi phiên. Chạy local hoặc LAN và ghi rõ topology, build, mode, viewport, cặp RTT quan sát được và thời đoạn reconnect. Dùng hai vai đối xứng, đổi attacker/defender và đổi bên đường truyền nếu có impairment. Một quan sát viên ghi thời điểm thao tác và ghép với trace hoặc snapshot authoritative trong test build.

| Phút | Bài chơi và quan sát |
| --- | --- |
| 0–5 | Offline rồi PvE. Di chuyển, Jump, Dash, ba đòn đất và ba đòn trên không. Ghi khó khăn khi thực hiện chuỗi và cảm nhận phản hồi di chuyển |
| 5–11 | Duel PvP. Đổi vai sau mỗi cặp trận. Thử đoán trước và phản ứng với parry trên từng stage, dùng E và chuột phải |
| 11–16 | Đổi điều kiện mạng nếu có. Thử Dash né Tam Kiếm Trận, đánh ở cự ly khác nhau, ghi hit reaction, stagger và khả năng trả đòn |
| 16–22 | Trận 3–4 người nếu đủ người. Đổi người bị hai attacker tập trung, ghi số lần thoát spawn và thời gian đến thao tác đầu tiên thành công |
| 22–25 | Chủ động ngắt một phiên rồi đợi reconnect. Ghi state sau welcome và hỏi cảm nhận độc lập sau khi hoàn thành bài |

## Phiếu theo encounter

| Phiên và thời điểm | Attacker / defender | Stage và mode | Điều kiện mạng, RTT | Input thực tế, tick/seq nếu có | Kết quả authoritative | Parry thử / thành công | Damage, defeat | Thoát spawn, thời gian |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | | |

Mỗi người tự đánh giá 1–5 cho phản hồi di chuyển, độ dễ dùng combo đất và không, khả năng đọc telegraph, Dash, né kiếm, công bằng, hit reaction, chịu stagger, thoát spawn, nhiều attacker và reconnect. Ghi một ví dụ khó hoặc tốt theo ID encounter và phân biệt phán đoán, phản ứng sau khi thấy đòn và bấm trước theo nhịp. Giữ phiếu cảm nhận tách khỏi trace khách quan. Dùng phiên nâng cao chỉ khi đã ghi rõ điều kiện nhân tạo và topology của người tham gia.
