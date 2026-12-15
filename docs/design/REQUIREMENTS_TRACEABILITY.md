# Ma trận truy vết Phase 3

Các bảng chính ghi mốc Phase 2–3. Bằng chứng cho chỉ số runtime, MP, EXP và thế giới Bích Lâm nằm ở [cập nhật Phase 4.1 + Phase 5.1A](#phase-41--phase-51a).

ID giữ nguyên từ Chương 2. [Danh mục nguồn](ACADEMIC_SOURCE_REFERENCE.md) có đủ 79 FR và 60 BR. Ma trận dưới đây rà soát từng ID ưu tiên và các sai khác tác động đến kiến trúc hoặc hành vi Phase 2. Cột kiểm thử mô tả bằng chứng cần có khi triển khai. Cột pha đích ghi phần đã triển khai hoặc pha dự kiến cho phần còn mở.

**Cập nhật Phase 3.1.** [Nền PostgreSQL](POSTGRESQL_FOUNDATION.md) bổ sung bằng chứng tầng dữ liệu cho FR01–FR04 và BR01/BR07–BR10, gồm tạo dữ liệu account/session, kiểm unique, FK, stats trong giao dịch và đọc theo account. FR06–FR10 có projection, seed và CAS nội bộ dùng ở pha sau. Các biên HTTP/WS, UI, chỉ số sản phẩm và nối lưu trữ vào gameplay tiếp tục theo cột khoảng cách.

**Cập nhật Phase 3.2.** FR01–FR04, phần HTTP của FR05 và BR01–BR06 có triển khai và test. FR11, FR12, BR11, BR12 và BR56–BR60 tiếp tục theo các pha gameplay và persistence. Cột kiểm thử của các hàng auth trỏ tới các tình huống đã bao phủ trong `tests/auth.test.ts` và `tests/database/authentication.test.ts`. [Hợp đồng HTTP](AUTHENTICATION_API.md) · [Kết quả xác minh](../benchmarks/AUTHENTICATION.md)

**Cập nhật Phase 3.3.** FR03–FR05, FR11, BR05, BR11 và BR14 có bằng chứng ở auth-enabled world. FR12 và FR17 có ánh xạ/reconnect cho Player tạm. BR55 và BR57 được kiểm lại ở vòng đời mới. Các phần nhân vật bền vững và BR58 tiếp tục theo các pha sau. [Giao thức và ranh giới](AUTHENTICATED_WEBSOCKET.md) · [Bằng chứng](../benchmarks/AUTHENTICATED_WEBSOCKET.md)

**Cập nhật Phase 3.4.** FR06, FR07, FR12 và BR07–BR10, BR12–BR13 đã có API, binding, profile dev và bằng chứng với PostgreSQL/WebSocket. FR08 có thuộc tính gốc lưu trữ. FR10 và phần resume entity của FR17, BR56, BR58–BR60 còn ở Phase 3.5. [Thiết kế](CHARACTER_MANAGEMENT.md) · [Bằng chứng](../benchmarks/CHARACTER_MANAGEMENT.md)

**Cập nhật Phase 3.5A.** FR09 và BR13 có thêm vị trí đã commit và fallback trong JOIN. FR10 có autosave vị trí qua CAS. FR12, BR12 và BR60 giữ quyền điều khiển riêng với thế hệ ghi. FR17, BR56 và BR59 có nạp lại X/Y đã commit vào Player mới. BR55 và BR57 tiếp tục dùng heartbeat, despawn và reset sequence. BR58, resume cùng entity, lưu tiến trình và final save thuộc các pha sau. [Thiết kế và ranh giới](CHARACTER_PERSISTENCE.md)

**Cập nhật Phase 3.5B.** FR12, FR17, BR12 và BR55–BR60 có vòng đời entity tách socket, re-auth và kiểm chủ trong JOIN, reserve theo thế hệ và ACK mới. BR58 được kiểm trong cửa sổ grace với combat authoritative. Hết retention hoặc restart vẫn có đường fresh với X/Y đã commit. [Thiết kế](CHARACTER_RESUME.md) · [Bằng chứng](../benchmarks/CHARACTER_RESUME.md)

**Cập nhật Phase 3.5C.** FR10 có final CAS X/Y và recovery qua khóa hàng. FR12/FR17, BR56/BR59/BR60 có bằng chứng fresh JOIN sau finalization và restart qua kiểm chủ, fence và ACK. BR58 vẫn chỉ có kết quả cho combat trong retention. [Thiết kế](CHARACTER_FINALIZATION.md) · [Bằng chứng](../benchmarks/CHARACTER_FINALIZATION.md)

**Cập nhật Phase 3.5D.** FR09 và BR13 được kiểm qua load X/Y và fallback có ACK. FR10 có bằng chứng version quan sát độc lập khi rớt COMMIT request/reply. FR12, FR17, BR12 và BR55–BR60 được kiểm qua sức chứa 64 retained/finalizing, auth/ownership, ACK và resume/fresh. BR57 tiếp tục dùng hồi quy đối chiếu sequence và action cũ. Phạm vi BR58 vẫn nằm trong retention và thiếu continuity combat sau fresh load. [Phân loại nghiệm thu](../PHASE_3_5_ACCEPTANCE.md) · [Bằng chứng](../benchmarks/PERSISTENCE_ACCEPTANCE.md)

**Cập nhật Phase 3.6A.** UC01/UC02 và FR01–FR04 có bằng chứng Chrome qua form thật, khôi phục phiên và logout xác nhận trong PostgreSQL. FR05/BR05 chặn mở sảnh khi phiên chưa được xác minh. FR11/BR11 và BR14 giữ các cổng admission hiện có. Sảnh Phase 3.6A chỉ dùng HTTP. BR01/BR02 có kiểm tra lỗi 409 và validation trên form. BR03/BR04 tiếp tục do backend bảo đảm. BR06 có kiểm thử 429 và Retry-After ngay trên form. [Bằng chứng Phase 3.6A](AUTHENTICATION_UI.md)

**Cập nhật Phase 3.6B.** FR06 và FR07 có bằng chứng Chrome với form thật, roster theo account, chọn bằng UUID, tạo và đối soát khi quota cũ. FR08 có hiển thị giá trị gốc và chuỗi kinh nghiệm BIGINT. BR07–BR10 tiếp tục được server áp dụng và có xác minh UI với hai tài khoản. Biên admission và reconnect UI nằm ở Phase 3.6C. [Bằng chứng Phase 3.6B](CHARACTER_UI.md)

**Cập nhật Phase 3.6C.** FR11–FR16 và BR11–BR14 có đường UI vào thế giới từ Character ID đã xác minh, giữ các cổng protocol và input hiện hành. FR17 và BR55–BR60 thêm bằng chứng Chrome cho reconnect, phân biệt fresh/resumed, vô hiệu hóa input và quyền server. FR18 có HUD trạng thái và đồng bộ, phần RTT trong HUD còn mở. BR58 giữ phạm vi retention, fresh hoặc restart vẫn có giới hạn trạng thái combat. [Vào thế giới](WORLD_ADMISSION_UI.md) · [Kết nối](CONNECTION_UX.md)

## Tài khoản, nhân vật và kết nối

| ID | Thiết kế học thuật | Hiện trạng | Trạng thái | Khoảng cách | Pha đích | Kiểm thử cần có | Quyết định cần duyệt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FR01 | Đăng ký username/email/password | Form Register gọi POST register, backend kiểm và tạo account | Đạt HTTP và UI | Xác minh email ở pha sau | 3.2, 3.6A | Chrome 201, 409, validation, lỗi DB qua integration | Chính sách định danh và mật khẩu đã ghi |
| FR02 | Login bằng username hoặc email | Form Login gửi username hoặc email, backend dùng định danh canonical và Argon2id | Đạt HTTP và UI | Tích hợp UI nhân vật | 3.2, 3.6A | Chrome dùng username/email và sai credential, account inactive qua integration | Phân biệt theo @ |
| FR03 | Xác thực và cấp phiên truy cập | JWT và PostgreSQL session, UI đọc danh tính đã kiểm tra để mở sảnh | Đạt HTTP, UI và auth-enabled WS | Kiểm luồng admission từ UI | 3.2–3.6A | JWT, expiry, rotation, renewal, reconnect và reload Chrome | Hạn session và lease |
| FR04 | Logout và kết thúc phiên hiện tại | UI gọi POST logout, server thu hồi session và socket sau commit | Đạt HTTP, UI và auth-enabled WS | Logout toàn tài khoản ở pha sau nếu cần | 3.2, 3.3, 3.6A | Logout lặp, race, session khác còn quyền, thu hồi và lỗi mạng trên Chrome | Runtime cleanup trước HTTP 204 |
| FR05 | Chặn chức năng khi chưa xác thực hoặc phiên sai | Guard HTTP và AUTH/JOIN có kiểm chủ/ACK cho gameplay | Đạt auth-enabled | Kiểm lại khi mở resume entity | 3.2–3.5 | Thiếu token, revoked, hết hạn, sai chủ, DB lỗi | Guest dev khi auth tắt |
| FR06 | Tạo nhân vật theo tên và hệ phái | Form đọc catalog và POST tạo stats nguyên tử với profile dev | Đạt API và UI dev | Profile sản phẩm | 3.4, 3.6B | Tên tiếng Việt, trùng tên, quota cạnh tranh, class khóa, đối soát | Quota, hệ phái mở, bộ chỉ số |
| FR07 | Xem và chọn nhân vật thuộc tài khoản | UI đọc roster và xác minh chi tiết bằng ID. JOIN kiểm lại quyền ở backend | Đạt API/WS và UI chọn | Handoff sang admission UI | 3.4, 3.6B, 3.6C | Hai account, chi tiết khác chủ, race logout và phản hồi cũ | Luồng UI nhiều tab |
| FR08 | Quản lý HP, MP, tấn công, level, cảnh giới | Stats gốc, level, experience và realm có lưu trữ, API và UI chi tiết | Một phần | Ánh xạ thuộc tính runtime, MP, progression | 3.4, 3.6B và pha sau | Đối chiếu PostgreSQL, BIGINT chính xác | Công thức, persistence HP/MP |
| FR09 | Vị trí, hướng và trạng thái trong thế giới | GameWorld authoritative, nạp X/Y hợp lệ khi JOIN và fallback theo slot | Một phần | Khôi phục state runtime khi resume | 3.5A, 3.5B | Snapshot đầu khớp X/Y đã ghi | Điều kiện giữ entity và state |
| FR10 | Lưu và khôi phục tiến trình | Autosave, final CAS và recovery X/Y đã commit qua restart | Một phần | Progression | 3.5A, 3.5C | Restart sau shutdown/crash, CAS conflict, COMMIT chưa xác nhận | Chính sách progression |
| FR11 | WebSocket gameplay sau xác thực | UI dùng Character ID đã xác minh, auth subprotocol, JWT/DB guard, JOIN và ACK | Đạt local | Xác minh đa trình duyệt | 3.3, 3.6C | Guest bypass, sai Origin, JWT sai, legacy/compact và Chrome | Guest dev dùng mode riêng |
| FR12 | Ánh xạ mỗi kết nối với nhân vật | Socket bind session/account và thế hệ controller trên entity theo Character ID/UUID | Đạt local | Phạm vi một tiến trình | 3.5B, 3.5C | Controller trùng, callback cũ và JOIN có ACK sau restart | Chính sách grace |
| FR17 | Nối lại và đồng bộ trạng thái hiện tại | Resume đầy đủ trong grace, fresh nạp X/Y đã commit sau expiry hoặc restart | Đạt local theo phạm vi lưu | Transient combat không khôi phục qua fresh | 3.5B, 3.5C | Fresh ACK, giữ HP trong grace, chờ save và kiểm checkpoint | Chính sách grace và recovery |
| BR01 | Username/email duy nhất | UNIQUE tại PostgreSQL và canonical hóa ASCII | Đạt HTTP | Theo dõi enumeration do 409 | 3.2 | Trùng username và trùng email đồng thời | Cùng mã lỗi duplicate |
| BR02 | Trường bắt buộc và hợp định dạng | Schema JSON, email, username và Unicode password | Đạt HTTP | Email ownership ở pha sau | 3.2 | Kiểu sai, quá dài, email sai và confirmation | HTTP body UTF-8 tối đa 8 KiB |
| BR03 | Băm an toàn, UC01 nêu Argon2id | Async Argon2id và PHC trong PostgreSQL | Đạt HTTP | Danh sách mật khẩu đã lộ và chính sách rehash | 3.2 | Verify đúng/sai, salt, queue và hash trong DB | Chi phí, ngân sách đã cấu hình |
| BR04 | Access token có chữ ký và thời hạn | HS256, claims bắt buộc, TTL và issuer/audience | Đạt HTTP | Quy trình quay khóa trong triển khai nhiều máy | 3.2 | Chữ ký, issuer, audience, expiry và claim type sai | Secret ngẫu nhiên và clock tolerance 0 |
| BR05 | Chức năng bảo vệ chỉ dùng phiên còn hiệu lực | Guard HTTP, kiểm session khi JOIN, runtime expiry, logout và batch lease | Đạt auth-enabled | Tái sử dụng guard khi resume entity | 3.2–3.5 | Phiên hết hạn, revoked, inactive và lỗi DB | Fail closed khi lease hết |
| BR06 | Giới hạn tần suất login | Giới hạn theo IP và canonical identifier | Đạt HTTP | Chính sách proxy và distributed nếu triển khai | 3.2 | 429, expiry, capacity và gấp hoa thường | Cửa sổ và khóa admission |
| BR07 | Nhân vật có tài khoản hợp lệ | FK bắt buộc và kiểm lại account/session khi tạo | Đạt 3.4 | Quy trình đóng account | 3.4 | Không tạo orphan và phiên inactive bị từ chối | Vòng đời khi account đóng |
| BR08 | Tên nhân vật duy nhất toàn hệ thống | UK PostgreSQL, NFC và collation C | Đạt 3.4 | Duyệt chính sách tên cho sản phẩm | 3.4 | Trùng tên NFC và đồng thời | Hoa/thường và ký tự |
| BR09 | Server khởi tạo stats theo hệ phái | Profile phát triển cho ba hệ phái, catalog thực và tạo stats phía server | Đạt dev | Duyệt profile sản phẩm | 3.4, Package 05 | Class hợp lệ, khởi tạo nguyên tử và chặn client gửi stats giả | Cân bằng sản phẩm |
| BR10 | Không truy cập hoặc điều khiển nhân vật khác chủ | API và JOIN kiểm ownership, input gắn socket đã ACK | Đạt 3.4 | Kiểm lại trong resume | 3.4, 3.5 | Cross-account list/detail/JOIN và race logout | Chính sách resume |
| BR11 | Chỉ phiên đã xác thực mới vào world | Auth upgrade, AUTH kiểm DB và JOIN kiểm lease và ownership | Đạt auth-enabled | Giữ các kiểm tra khi resume entity | 3.3–3.5 | Cả hai codec bị gác trước auth | Thương lượng JOIN có Character ID |
| BR12 | Một controller hợp lệ tại một thời điểm | Reserve controller theo thế hệ cho entity đang giữ account và Character ID | Đạt 3.5B local | Mô hình đa tiến trình nếu mở rộng | 3.5B | Hai resume đồng thời và ACK cũ | Giữ cấm takeover khi controller còn hợp lệ |
| BR13 | Vị trí/trạng thái ban đầu do server | Server nạp X/Y theo bán kính, fallback theo slot khi tọa độ lỗi | Đạt ở JOIN 3.5A | Spawn và resume theo chính sách grace | 3.5A, 3.5B | Tọa độ ngoài biên, map sai, stats thiếu | Quy tắc resume |
| BR14 | Input sau join và đồng bộ ban đầu | Tick và challenge ACK sau snapshot đầu | Đạt auth-enabled | Kiểm lại khi tích hợp resume | 3.3 | Input trước AUTH, JOIN, ACK và ACK sai | Giữ state authoritative |
| BR55 | Phát hiện kết nối không hoạt động | Heartbeat, deadline và backpressure thu hồi controller, giữ entity theo grace | Đạt local | Soak dài hạn và mạng ngoài loopback | 3.5B, 3.5D | Socket câm, slow reader, close và 64 slot | Chính sách vận hành |
| BR56 | Resume phải xác thực và kiểm chủ | AUTH mới, đọc quyền trong PostgreSQL và kiểm lại lease/deadline khi reserve và ACK | Đạt local | Stress theo Phase 3.5D | 3.5B, 3.5C | Sai chủ sau restart, revoke, logout lookup, JWT/lease hết hạn | Chính sách resume sau restart |
| BR57 | Không replay input chiến đấu hết hạn | Release xóa action/intent. ACK mới mở sequence theo socket mới | Đạt 3.5B local | Hồi quy dài hạn khi churn | 3.5B, 3.5D | Clear queue/buffer, ACK cũ, input trước ACK | Chốt giao thức trước phát hành |
| BR58 | Mất kết nối không cho miễn nhiễm hay đổi kết quả | Trong grace, melee/phi kiếm/Dummy vẫn gây sát thương và defeat/respawn tiếp tục | Một phần | Hết hạn, fresh load và restart có thể làm mất transient combat | 3.5B–3.5D | Hit và defeat khi detached, resume trong respawn, hard cap | Duyệt grace, hệ quả sau expiry và recovery |
| BR59 | Khôi phục từ trạng thái server hiện tại | Full snapshot từ entity khi resume. Fresh đọc X/Y đã commit sau restart | Đạt local theo phạm vi lưu | HP và transient combat được tạo lại | 3.5B, 3.5C | Resume sau hit/defeat, khôi phục checkpoint sau crash | Trạng thái giữ qua restart |
| BR60 | Không sinh nhiều entity/controller cho cùng nhân vật khi nối lại | Registry giữ owner sau despawn, CAS và khóa hàng giới hạn hiệu lực của writer cũ trước fresh JOIN | Đạt một tiến trình local | Đa tiến trình ngoài phạm vi | 3.5B, 3.5C | 64 retained, JOIN cạnh tranh, callback cũ và pending save | Quyền takeover và recovery |

## Chênh lệch gameplay và mạng cần rà soát

| ID | Thiết kế học thuật | Hiện trạng | Trạng thái | Khoảng cách | Pha đích | Kiểm thử cần có | Quyết định cần duyệt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FR45, BR18 | Bản đồ mở 2400 × 2400 và biên/vật cản | `WORLD_SIZE` 1280 × 720, arena và clamp | Khác | World/map, collision và camera | Mở rộng thế giới | Góc/biên, tọa độ aim và spawn, tải | Khi nào chuyển map sản phẩm |
| FR36, BR28, BR29, BR33 | Parry authoritative 180 ms chặn đòn đủ điều kiện | `PARRY_CONFIG` 180 ms, server quyết kết quả | Đạt Phase 2 theo phạm vi combat | Giữ điều kiện melee, projectile và timing | Hồi quy Phase 3 | Biên active, hit/projectile và PvE/PvP | Giữ Phase 2 |
| BR32 | Recovery thất bại 320 ms | `combat.ts` 280 ms | Khác | Giá trị cân bằng | Sau Phase 3 | Thất bại và biên chuyển trạng thái | Duyệt cân bằng trước khi đổi |
| FR37, BR30 | Parry gây stagger 1,3 giây khi không miễn nhiễm | 0,85 giây từ cấu hình và nhánh PvP/Dummy; hit thường có timer riêng | Khác | Thời lượng và đối tượng | Sau Phase 3 | Đo thật theo tick và chain stagger | Duyệt cân bằng |
| BR31 | Stagger tăng sát thương hợp lệ 50% | Dummy nhận 1,5× ở melee/đòn lao offline/phi kiếm, đường damage trực tiếp lên Player không dùng hệ số chung | Một phần | Phạm vi áp dụng theo mục tiêu/skill/mode | Sau Phase 3 | Tách Player và Dummy, melee và projectile | Chốt phạm vi bonus |
| FR23, BR19 | Prediction local và reconciliation/replay theo ack | `lastProcessedSeq` và snapshot buffer, chưa prediction gameplay hoặc rewind/replay | Một phần | State dự đoán và correction | Nâng cấp mạng sau Phase 3 | Lệch vị trí, packet reorder/loss, reset khi reconnect | Phạm vi dự đoán và correction |
| FR24 | Nội suy thực thể từ xa | `NetworkClient` có lịch sử snapshot và delay mặc định 100 ms ở 20 Hz | Đạt Phase 2 | Giữ đường UI và codec | Hồi quy Phase 3 | Interpolation với jitter và reset | Giữ baseline |
| UC10, BR33, Chương 1 | Lag compensation theo trạng thái lịch sử trong giới hạn server | Kết quả theo tick server khi xử lý input, không rewind hitbox | Hoãn | Lịch sử tick và chính sách công bằng | Nâng cấp mạng sau Phase 3 | Parry/hit với độ trễ lệch và trần rewind | Min/max, fairness và anti-abuse |
| FR40, BR34–BR39 | Launcher, phi thân, combo Z do server mô phỏng | Offline có `LAUNCHER`/phi thân, online có jump và aerial combo nhưng action schema thiếu launcher | Một phần | Đồng bộ Launcher và pursuit | Gameplay sau Phase 3 | Hit XY/Z, điều kiện pursuit và landing | Phạm vi và cân bằng |
| FR41, BR40–BR44 | Lướt Xuyên Kiếm và Tam Kiếm Trận có cấu hình server | `SKILL_1` offline, `SKILL_2` online với cooldown và dedup | Một phần | Skill 1 qua protocol, không chỉ là Dash | Gameplay sau Phase 3 | Skill1 hit/cooldown/duplicate theo mode | Duyệt gameplay theo hệ phái |
| FR08, FR21, FR42, FR55, BR42 | Linh lực, tiêu hao, giới hạn, sync và HUD | Runtime/canonical snapshot hiện thiếu MP; đã có cooldown và HP | Thiếu MP | Schema có `base_mp`, còn cost/regen/current MP và wire | Phase 3 danh mục → gameplay | MP không âm/vượt max, thiếu MP từ chối cast | Initial MP, regen, cost, lưu/đồng bộ |
| FR44, BR51–BR54, UC13 | Dead, chờ và gửi yêu cầu respawn; server xác minh | Online tự hồi sinh sau 0,6 giây ở vị trí server cùng ID runtime. Offline Player có nhánh reset HP riêng | Khác | Flow yêu cầu, UI và chính sách spawn cho character | Gameplay sau Phase 3, phối hợp resume | Không nhận input chết, timer, request lặp, đang hồi sinh khi reconnect | Auto hay yêu cầu, điểm hồi sinh, HP/MP sau hồi sinh |
| FR25, FR32, BR15, BR17, BR20, BR27 | Server authoritative, fixed-step 60 TPS | Node simulation 60 Hz, snapshot 20 Hz, client gửi input | Đạt Phase 2 | Cách ly I/O khi thêm auth/save | Hồi quy Phase 3 | Chạy 110 test và tải, auth/DB chậm không chặn tick | Giữ baseline |

## Các nhóm yêu cầu còn lại

| ID | Thiết kế học thuật | Hiện trạng | Trạng thái | Khoảng cách | Pha đích | Kiểm thử cần có | Quyết định cần duyệt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FR13–FR16 | Input, snapshot/event, thứ tự/rate limit và dọn kết nối | Tin v1 có parser, sequence, token bucket và cleanup | Đạt Phase 2 | Kiểm hồi quy qua auth/binding | Phase 3 WS | Invalid/stale/rate limit, pending, cũ disconnect | Giữ giới hạn baseline |
| FR18–FR20, FR22 | Thông tin kết nối/RTT, nhiều người, đồng bộ chuyển động và sự kiện | Có trạng thái kết nối, RTT trong harness, nhiều socket, vị trí/Z/hướng và các event chọn lọc. Snapshot chưa truyền đủ vận tốc hay mọi event học thuật | Một phần | HUD độ trễ, wire velocity/event nếu cần | Nâng cấp mạng/UI | RTT/hiển thị, backpressure, codec, spawn/despawn | Trường wire và event ưu tiên |
| FR26–FR31, BR16 | WASD/aim, vật lý/Z/Dash, giới hạn và collision | Di chuyển, aim, normalize, jump/dash, clamp arena, hitbox. Người chơi có thể đi xuyên nhau | Một phần | Vật cản và collision thế giới | Mở rộng thế giới | Diagonal, Z, i-frame, biên/vật cản | Collision geometry và chính sách đi xuyên |
| FR33–FR35, FR38–FR39, FR43, BR21–BR26 | Combo ba nhịp, frame data, hit, cancel, buffer, damage | Ground/aerial combo, startup/active/recovery, hitbox, các cancel và buffer hiện hành | Đạt Phase 2 theo luật hiện hành | Giữ luật và 150 ms buffer | Hồi quy Phase 3 | Thứ tự, trùng input, nhiều hit, cancel và damage | Giữ baseline, duyệt thay đổi balance riêng |
| FR46–FR49, BR45–BR47, BR50 | Enemy/spawn/AI authoritative, dừng đánh khi chết và respawn | Dummy tại server, phản đòn và tự reset, chưa có spawn catalog/AI open-world đầy đủ | Một phần | Enemy definitions/spawns và truy đuổi/quay về | Thế giới và AI | Target, aggro, cooldown, chết và respawn | AI, vị trí và chu kỳ |
| FR50, BR48–BR49 | Thưởng/EXP authoritative một lần cho sự kiện hợp lệ | Có hit/defeat runtime, chưa cấp thưởng bền vững | Hoãn | Event key, grant và update inventory/wallet | Phần thưởng | Sự kiện trùng, rollback, chống cấp hai lần | Điều kiện, pool và khóa idempotency |
| FR51–FR54, FR56–FR57 | Canvas, camera/minimap, biểu diễn Z, hiệu ứng cảnh báo và phản hồi | Canvas, hiển thị Z, telegraph, hiệu ứng hiện hành; arena cố định khác camera bám của world | Một phần | Camera, minimap và hoàn thiện hiệu ứng | Thế giới/UI | Viewport, camera biên, minimap, hiệu ứng không chặn tick | UX theo map và mode |
| FR58–FR62 | EXP/level, ba cảnh giới, kinh mạch, đột phá và chỉ số | EXP và cảnh giới bền vững, mốc kinh mạch dẫn xuất | FR60 và FR62 một phần | Level riêng, 9 tầng mỗi cảnh giới, chi phí và chỉ số server | Linh Đài và HUD Bích Lâm | Điều kiện Q003, cấp, nguyên liệu, ví, đột phá và recovery | Phân bổ kinh mạch, hình thái và cân bằng |
| FR63–FR67 | Inventory, sử dụng/equip, tính lại stats, cường hóa | Chưa có inventory bền vững | Hoãn | Bảng vật phẩm, giao dịch equip/enhance | Túi đồ và trang bị | Owner, slot, rollback, cập nhật stats đúng | Quy tắc item/slot/cường hóa |
| FR68–FR71 | Chat, mời/tham gia/rời nhóm và phối hợp | Có nhiều người trong arena, chưa có party/channel | Hoãn | Membership, ACL, chat và hỗ trợ đồng đội | Tổ đội và liên lạc | Quyền kênh, lời mời hết hạn, không trùng membership | Vai trò và nhóm/kênh |
| FR72–FR75 | Raid nhiều giai đoạn, 1v1/3v3, mùa giải và cân bằng | Có PvP thử nghiệm, chưa có raid, matchmaking hoặc rating | Hoãn | Raid/season/match/rating và công bằng | Raid và PvP xếp hạng | Contribution, team, result/rating một lần | Match rules, balance và season |
| FR76–FR77 | Chợ và lịch sử/toàn vẹn giao dịch | Shop NPC có biên nhận giao dịch | FR77 một phần, FR76 hoãn | Ví, túi và biên nhận mua NPC cùng commit | Cửa hàng Mộc Linh | Đồng thời, retry, ví/item nhất quán | Chợ người chơi, escrow, lịch sử giá và thuế |
| FR78–FR79 | Bang hội và công thành | Chưa có | Hoãn | Thành viên, lãnh thổ, siege | Bang hội/công thành | Quyền hội, một kết quả, cập nhật lãnh thổ | Quy tắc hội và siege |

Dùng [lộ trình DB](DATABASE_IMPLEMENTATION_ROADMAP.md) khi mở các nhóm hoãn. BR58 cần chính sách riêng cho kết nối lại trong chiến đấu để kết quả server vẫn có hiệu lực khi socket đã mất.


## Phase 3.6D

FR01–FR05 và BR01–BR06 theo các ca form, refresh, logout và thu hồi. FR06–FR08 và BR07–BR10 theo roster, quota và lựa chọn. FR11–FR18, BR11–BR14 và BR55–BR60 theo cổng admission, lifecycle và hồi quy PostgreSQL. BR58 vẫn giới hạn theo retention, FR18 chưa có RTT trên HUD. Phạm vi từng ca và trạng thái chạy nằm trong [ma trận nghiệm thu](../benchmarks/UI_ACCEPTANCE.md).


## Phase 3.7A

FR01–FR05 và BR01–BR06 có hồi quy auth/JWT/refresh/revoke. Phản hồi conflict khi đăng ký còn GGD-SEC-01. FR06–FR10, BR07–BR10 và BR13 có kiểm quyền chủ và toàn vẹn projection. FR11–FR18, BR11–BR14 và BR55–BR60 có hồi quy AUTH/JOIN/ACK, controller, lease, resume và finalization. BR58 tiếp tục giới hạn trong retention, và checkpoint chỉ phản ánh DB đã commit. Các cổng triển khai, Firefox, AT và browser với lỗi admission thật còn mở. [Bằng chứng và trạng thái](../security/SECURITY_AUDIT.md) · [Mô hình đe dọa](../security/THREAT_MODEL.md)


## Phase 3.7B

FR01–FR05 và BR01–BR06 có thông báo đăng ký chung, hồi quy refresh session quota và kiểm role tách biệt. FR06–FR18, BR07–BR14 và BR55–BR60 tiếp tục dựa vào quyền account, AUTH/ACK, CAS và retention. BR58 vẫn chỉ có bằng chứng trong thời gian retention. [Bằng chứng Phase 3.7B](../security/SECURITY_HARDENING.md)
## Bằng chứng Phase 3.7C

| ID | Cổng và phạm vi |
| --- | --- |
| FR01–FR05, BR01–BR06 | Regression HTTP/DB cho định danh, Argon2id, rotation, expiry, logout và quota. Giữ giới hạn tiết lộ qua HTTP 201/409 và thiết kế bearer. |
| FR06–FR07, BR07–BR10 | Profile development, catalog, tạo nhân vật, roster/detail và scope account qua HTTP/JOIN. Profile và đầy đủ bộ chỉ số sản phẩm còn chờ duyệt. |
| FR09–FR10, BR13 | Tọa độ từ GameWorld và checkpoint X/Y theo CAS. Hai FR còn một phần. FR08 giữ phạm vi thuộc tính gốc vì runtime MP và progression chưa hoàn chỉnh. |
| FR11–FR16, BR11–BR12, BR14 | Regression AUTH/JOIN/ACK, quyền controller và fencing, input/sequence, legacy/compact, deadline và cleanup trong một tiến trình. |
| FR17, BR55–BR60 | Retention, resume cùng entity, fresh admission và kiểm checkpoint theo từng topology ở báo cáo. BR58 vẫn một phần, BR59 giới hạn ở runtime còn giữ hoặc trường đã commit, BR60 trong một tiến trình authoritative. |
| FR18 | HUD có trạng thái kết nối. RTT của benchmark chưa thành chức năng RTT đầy đủ cho người chơi. |

Đối chiếu định nghĩa với [danh mục Chương 2](ACADEMIC_SOURCE_REFERENCE.md). Cột kết quả chạy nằm tại [Phase 3.7C](../security/INTEGRATED_SECURITY_TESTING.md).


## Phase 4.1 + Phase 5.1A

| Yêu cầu | Lát cắt triển khai | Giới hạn |
| --- | --- | --- |
| FR08, FR21, FR42, FR55, BR42 | Thuộc tính Kiếm Tu, HP/MP, tiêu hao khi phi kiếm phát thành công, HUD lấy dữ liệu server | HP/MP runtime. Công thức tạm thời và riêng Bích Lâm đối với tiêu hao |
| FR09–FR10, FR26–FR31, FR45, BR13, BR16 | Map Bích Lâm 2.400 × 2.400, spawn an toàn, quét va chạm và kiểm điểm lưu | Nhân vật tham quan giữ checkpoint Đấu trường. Chưa có dịch chuyển bản đồ bền vững qua UI |
| FR46–FR50, BR45–BR49 | Bốn Linh Thú, lãnh địa, vòng đời và EXP một lần mỗi UUID thế hệ | Chỉ thưởng đòn kết liễu hợp lệ. Loot, nhóm và tiền hoãn |
| FR51–FR54, FR56–FR57 | Camera bám, chỉnh viewport, đổi hệ tọa độ aim, Canvas địa hình và HUD | Minimap và xác minh accessibility mở rộng còn lại |
| FR58–FR62 | Đường cong EXP BIGINT, lên nhiều cấp và tăng chỉ số hiệu dụng | Đột phá và kinh mạch hoãn |
| FR11–FR18, BR55–BR60 | AUTH/JOIN/ACK, controller và resume, bề mặt giao thức mở rộng theo lựa chọn Bích Lâm | BR58 vẫn trong retention và Phase 3 vẫn chấp nhận có điều kiện |

[Thiết kế, cách chạy và kết quả](RPG_WORLD_FOUNDATION.md)

## Phase 4.2 + Phase 5.2

| Yêu cầu hiện có | Bằng chứng bổ sung |
| --- | --- |
| FR09–FR10, BR13 | Trạm dẫn đường ghi mốc nhiệm vụ. Ca PostgreSQL đối chiếu CAS vị trí và ghi EXP đồng thời. Visitor giữ điểm lưu Đấu trường. |
| FR11–FR17, BR55–BR60 | Subprotocol opt-in, đọc lại nhật ký sau ACK, giữ tiến độ khi resume và vào mới. |
| FR46–FR50, BR45–BR49 | Q002 dùng sự kiện kết liễu và UUID đời quái. Tiến độ và EXP quái cùng commit một lần. |
| FR51–FR55 | Marker, gợi ý tương tác, bản đồ nhỏ, nhật ký và tiến độ từ server. Chrome kiểm giữ phím và dùng skill khi đối thoại mở. |
| FR58–FR62 | Ba phần thưởng nhiệm vụ cấp EXP qua ledger và giữ số nguyên BIGINT. Đột phá và kinh mạch vẫn thuộc lát cắt sau. |

Chuỗi nhiệm vụ là nội dung gameplay bổ sung cho phạm vi FR/BR hiện có. [Thiết kế và kiểm thử](QUEST_WORLD_INTERACTION.md)

## Accelerated Package 03

| Yêu cầu hiện có | Bằng chứng bổ sung |
| --- | --- |
| FR11–FR17, BR55–BR60 | Túi, ví và trang bị đồng bộ sau ACK. Kiểm resume, vào mới và khởi động lại backend. |
| FR46–FR50, BR45–BR49 | Loot gắn đời Linh Thú và người kết liễu. Có test độc lập hai chủ, nhặt đồng thời, hết hạn, túi đầy và chống lặp. |
| FR51–FR55 | Marker loot, lời nhắc nhặt, túi 30 ô, ví và bảng trang bị bằng DOM/Canvas. |
| FR63–FR67 | Lát cắt stack, đổi ô, trang bị, tháo và dùng đan. Chỉ số hiệu dụng được dùng trong chiến đấu Bích Lâm. Nâng cấp trang bị nằm ngoài lát cắt. |

[Thiết kế và kết quả](LOOT_INVENTORY_EQUIPMENT.md)

## Accelerated Package 03B

| Yêu cầu hiện có | Bằng chứng bổ sung |
| --- | --- |
| FR11–FR17, BR10–BR15, BR55–BR60 | Shop kiểm chủ, controller, ACK, lease và vị trí server. Loopback kiểm phạm vi, đọc biên nhận đúng chủ và resume. |
| FR63–FR66 | Gộp stack và giữ giới hạn túi 30 ô khi mua. Chrome mua đan và trang bị kiếm từ hành trang, công hiệu dụng 12 → 17. |
| FR76–FR77 | FR77 có bằng chứng cho giao dịch NPC với giá server, ví BIGINT và biên nhận chống ghi lặp. FR76 và chợ người chơi vẫn hoãn. |

[Thiết kế và bằng chứng](NPC_SHOP_ECONOMY.md)

## Accelerated Package 04

| Yêu cầu | Bằng chứng bổ sung |
| --- | --- |
| FR58–FR59, FR61 | EXP và level độc lập với Luyện Khí, Trúc Cơ và Kim Đan. SQL thử Q003, điều kiện tài nguyên, đột phá hai ranh giới, trần và chống lặp. |
| FR60 | ID nút, điều kiện nút trước, mốc tầng và trạng thái mở do server chiếu. Phân bổ và nâng cấp từng nút còn mở. |
| FR62 | Trần HP/MP và sát thương Bích Lâm dùng cộng điểm tu luyện. Hình thái riêng theo tiến trình còn mở. |
| BR10–BR15, BR55–BR60 | Scope nhân vật, controller và ACK, phạm vi Linh Đài, CAS vị trí, khôi phục sau mất phản hồi và khởi động lại. Các giới hạn Phase 3 giữ theo báo cáo. |

[Thiết kế và bằng chứng](CULTIVATION_REALM_PROGRESSION.md)

## Accelerated Package 05

| Yêu cầu | Bằng chứng bổ sung |
| --- | --- |
| FR06–FR08, BR07–BR10 | Ba profile phát triển, tạo nguyên tử theo class catalog và UI roster nêu giới hạn Đấu trường. |
| FR31–FR35, FR41, BR40–BR44 | Đòn chính và chiêu đặc trưng theo class server, quét đạn phép, thời điểm trừ MP và hồi chiêu. |
| FR46–FR50, BR45–BR49 | Ba class gây sát thương cùng một đời Linh Thú. Server kết toán EXP, chiến lợi phẩm và tiến độ Q002 một lần cho đòn kết liễu. |
| FR63–FR66 | Vũ khí theo class, giáp/ngọc chung, hành trang một lần và effective stats được dùng trong Bích Lâm. |
| BR55–BR60 | Mất controller hủy lượt đang thi triển, đạn và trận. Hồi chiêu được giữ khi còn thực thể hoặc trong thời hạn lưu runtime. |

[Thiết kế và kiểm chứng](CHARACTER_CLASSES_COMBAT.md)

## Accelerated Package 06

| FR/BR liên quan | Bằng chứng hiện có |
| --- | --- |
| FR09–FR18, FR45, BR13, BR16, BR55–BR60 | Map catalog, spawn, cổng kiểm điều kiện, ACK theo vùng, resume trong retention và bảo toàn checkpoint gốc |
| FR46–FR50, BR45–BR49 | Quái di tích và boss authoritative, cảnh báo trước đòn, một ledger/đời quái, giữ quy tắc kết liễu |
| FR51–FR55 | Canvas vùng, minimap, bản đồ M, gợi ý cổng, vị trí, khu an toàn và trạng thái boss |
| FR58–FR67, FR77 | Nhiệm vụ liên vùng, loot có map, EXP và giao dịch NPC thành phố trên cùng cơ chế PostgreSQL |

[Phạm vi và kiểm chứng](WORLD_EXPANSION_BOSS_SYSTEM.md)
