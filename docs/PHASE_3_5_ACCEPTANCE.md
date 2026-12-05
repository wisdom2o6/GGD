# Nghiệm thu GGD Phase 3.5

**LOCALLY ACCEPTED — compact PvP và persistence trên loopback.**

Phạm vi đánh giá gồm nhân vật bền vững theo Character ID, quyền điều khiển trong một tiến trình, nạp và lưu vị trí X/Y, resume cùng entity trong grace, final save và recovery từ PostgreSQL sau restart. Cổng được đặt trong [báo cáo Phase 3.5D](benchmarks/PERSISTENCE_ACCEPTANCE.md).

Cả hai cổng lỗi của Phase 3.5C đạt trong ba lượt chạy lại với nguyên workload. Ba lượt ordinary 64 client nối tiếp đạt toàn bộ cổng. Soak thứ hai hoàn tất 1.800 giây, đạt toàn bộ cổng, xác nhận 64/64 dirty projection khi shutdown và đọc khớp version/X/Y từ PostgreSQL. Lượt soak đầu trượt vì fixture JWT hết hạn gần cuối. Các lỗi overrun khi chạy nhiều benchmark cùng máy, và các lần chạy lại, vẫn có trong ledger. Nghiệm thu áp dụng cho workload local tương đương chạy nối tiếp, với hạn chế co-load đã đo được.

## Phân loại bằng chứng

| Năng lực | Bằng chứng |
| --- | --- |
| Persistent identity và ownership | Cùng Character ID sau reconnect/restart, fresh UUID, kiểm account/character/map và ACK mới qua WebSocket |
| Vị trí server-authoritative | Kiểm X/Y hợp lệ, fallback trước ACK, autosave/final CAS, DB row được quan sát qua kết nối độc lập |
| Same-entity resume | Giữ UUID, HP, hành vi combat và thế hệ lưu trong retention. Controller mới nhận baseline và ACK mới |
| Final save và fencing | Hai job, 64 owner, freeze tại despawn, xếp sau autosave, chặn JOIN trong khi quyền ghi cũ còn giữ |
| Shutdown và crash recovery | Windows Ctrl+C và IPC qua launcher, drain active/retained, deadline khi row bị khóa, SIGKILL giữa các checkpoint |
| Unknown COMMIT | Fault cắt COMMIT request cho version 0 và unresolved. Cắt reply sau COMMIT cho version 1 và equivalent. Recovery quan sát bằng khóa hàng |

## Phạm vi yêu cầu học thuật

FR09 và BR13 có vị trí và trạng thái ban đầu do server xác định. FR10 có lưu và phục hồi checkpoint X/Y. Tiến trình phát triển, XP và phần thưởng nằm ngoài lát cắt hiện tại. FR12, FR17, BR12 và BR55–BR60 có bằng chứng theo từng biên vòng đời ở ma trận. BR58 có bằng chứng trong retention. Fresh load và restart tạo lại HP/MP, cooldown và trạng thái defeat/respawn. [Truy vết yêu cầu](design/REQUIREMENTS_TRACEABILITY.md)

## Ma trận cổng kỹ thuật

| Cổng | Kết quả xác minh |
| --- | --- |
| Build và hồi quy | Typecheck, Vite build, 136/136 test thường và 52/52 mục PostgreSQL/WebSocket |
| Định danh, auth, combat và fencing | Không trùng writable owner, stale write hay unauthorized access trong bộ kiểm. Chrome và WebSocket xác nhận ACK mới |
| Sức chứa độc lập | 72 transport, 64 admission slot, 64 entity, 64 persistence owner, hai job lưu, bốn connection và tám chỗ đợi của DB. Cleanup thành công |
| Finalization khi lỗi pre-COMMIT, p95 ≤ 4 s | Ba lượt 8 client đạt 3,33–3,38 s, ba lượt 64 đạt 3,33–3,39 s |
| Queue trước outage với autosave 1,2 s, p95 ≤ 750 ms | Ba lượt 64 client đạt 11,06–11,83 ms, với 420–422 mẫu mỗi lượt |
| Tần suất, tick, overrun, gap và payload | 8 và 32 đạt ba lượt thông thường. 64 đạt ba lượt nối tiếp cùng workload. Hai lỗi overrun ở lượt chạy đồng thời được giữ lại |
| AUTH, JOIN và resume | Các cổng 250/350/350 ms đạt trong workload được xác minh. Respawn/combat và quyền điều khiển giữ theo rule hiện có |
| Shutdown với DB khả dụng và DB outage | Xác nhận toàn bộ dirty projection trong các lượt shutdown bình thường. Outage 64 kết thúc khoảng 7,12 s và báo đầy đủ unresolved. Row lock quá hạn được kiểm trong subprocess |
| Soak 64 client, 1.800 giây | Lượt chạy lại có 3/108.001 overrun, zero healthy disconnect, 64/64 projection shutdown và 64/64 checkpoint khớp |

## Giới hạn vận hành và quyết định sản phẩm

Profile `development` và grace 15 giây, hard cap 30 giây, quiet 5 giây vẫn là chính sách thử nghiệm. Một lần mất process có thể làm mất X/Y thay đổi từ checkpoint cuối. DB outage có thể khiến shutdown thoát lỗi với projection chưa xác nhận. Bằng chứng hiện có là PostgreSQL/WebSocket thật trên loopback, Chrome headless và process Windows. Quyết định về trải nghiệm người chơi, mạng WAN, profile sản phẩm và triển khai production cần được đánh giá riêng.

Các điều kiện kỹ thuật local của backend cho Phase 3.6 đã có bằng chứng. Phase 3.6 ở trạng thái chờ yêu cầu triển khai UI và quyết định chính sách sản phẩm.
