# Lộ trình

## Phase 1 | Nền tảng multiplayer

- Hoàn thành kết nối và quản lý phiên WebSocket, di chuyển do máy chủ mô phỏng, snapshot, nội suy người chơi từ xa và chế độ luyện tập offline.

## Phase 2.1 | Kỹ năng di chuyển

Hoàn thành nhảy/dash authoritative, yêu cầu một lần trong giao thức v1, hiệu ứng Canvas và kiểm thử hai client.

## Phase 2.2 | Dummy và đánh thường

Hoàn thành dummy thụ động dùng chung, nhịp đầu đánh thường trên đất và trên không, HP, trạng thái gục/reset và phản hồi hit. Đã kiểm thử cả hai người đánh cùng mục tiêu và rời phiên giữa giao tranh.

## Phase 2.3A | Dummy phản công

Hoàn thành chọn mục tiêu, khóa hướng, phản công cận chiến, hit reaction và hồi phục tạm thời của player trên máy chủ.

## Phase 2.3B | Combo nâng cao

Chuyển các nhịp còn lại của combo đất và không chiến, reset combo, bộ đệm và điều kiện cancel lên máy chủ. Kiểm thử khi dummy chen đòn hoặc người chơi bị stagger giữa chuỗi.

## Phase 2.3C | Parry và phòng thủ

Đưa parry, cửa sổ phòng thủ và phản ứng đối với đòn bị đỡ lên máy chủ. Kiểm thử tương tác với dash, nhảy và combo.

## Phase 2.4 | Projectile và PvP

Thiết kế vòng đời projectile authoritative và kiểm tra bổ sung trước khi bật sát thương giữa người chơi.

## Phase 2.5 | Kiểm thử và tối ưu chiến đấu

Đo độ trễ, độ ổn định khi nhiều người cùng giao tranh và chi phí snapshot. Mở rộng các bài kiểm thử về input đồng thời, rời phiên và chính xác hitbox.

Tài khoản, lưu dữ liệu nhân vật và tích hợp cơ sở dữ liệu được hoãn đến Phase 3. Vật phẩm, nhiệm vụ, chat, matchmaking và triển khai production nằm ngoài Phase 2.3A.
