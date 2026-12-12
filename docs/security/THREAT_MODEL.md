# Mô hình đe dọa GGD Phase 3.7A

Ngày rà soát 06/12/2026, Windows và PostgreSQL 18.6. Phạm vi một tiến trình GGD trên loopback, với trình duyệt Chrome và fixture trên `ggd_test`. Kiến trúc triển khai trong sơ đồ là ranh giới dự kiến cần xác minh khi có reverse proxy thật. [Nghiệm thu Phase 3.5](../PHASE_3_5_ACCEPTANCE.md) · [Nghiệm thu Phase 3.6](../PHASE_3_6_ACCEPTANCE.md)

## Tài sản và tác nhân

| Tài sản cần bảo vệ | Bất biến |
| --- | --- |
| Tài khoản, email, password hash | Giữ bí mật và toàn vẹn, dùng định danh chính tắc và mật khẩu chỉ lưu dưới dạng hash. |
| JWT, signing key, refresh cookie/digest, phiên | Chỉ cấp quyền trong hạn, đúng tài khoản và phiên. Server có thể thu hồi phiên. Bảo vệ key và đường truyền. |
| Roster, danh mục, stats, bản đồ, checkpoint X/Y và version | Kiểm chủ khi đọc/tạo/điều khiển, chỉ dùng projection của server, checkpoint có CAS. |
| Controller và entity của GameWorld | Một controller mỗi entity và ràng buộc account trong tiến trình. Ý định từ client đi qua kiểm xác thực, đồng bộ và input. |
| Tài nguyên và bằng chứng vận hành | HTTP, worker Argon2, transport, tick, pool, hàng đợi lưu và log phải có giới hạn, giải phóng tài nguyên và tránh lưu bí mật. |

Tác nhân gồm khách chưa đăng nhập, account hợp lệ, client đã sửa, trình duyệt/tab khác cùng hoặc khác origin, operator chạy launcher và migration, và tiến trình proxy/DB. Origin là tín hiệu an toàn từ trình duyệt và một điều kiện định tuyến. Danh tính phải đến từ JWT đã kiểm cùng phiên còn hiệu lực. Client đã sửa vẫn có thể gửi ý định bất kỳ trong phạm vi schema và quyền cho phép.

## Luồng dữ liệu

```mermaid
flowchart LR
  subgraph Client["Máy khách · không tin dữ liệu đầu vào"]
    Guest["Khách và trình duyệt chưa đăng nhập"]
    Signed["Trình duyệt đã đăng nhập · token bộ nhớ, cookie"]
    Modified["Client đã sửa"]
  end
  subgraph Local["Tiến trình GGD · một instance"]
    Http["HTTP auth và Character API"]
    Ws["WebSocket /play"]
    Jwt["JWT verifier và refresh rotation"]
    Ownership["Phiên, quyền sở hữu và controller registry"]
    World["GameWorld · tick và combat"]
    Save["Scheduler · projection, CAS và recovery"]
  end
  subgraph Data["Ranh giới PostgreSQL"]
    Repo["Repository và tài khoản DB"]
    Db[("Accounts, sessions, catalog, nhân vật, stats")]
  end
  Operator["Operator · launcher, env và migration"]
  Proxy["Reverse proxy HTTPS/WSS dự kiến · local dùng loopback"]
  Guest -->|"B1 đăng ký / login"| Proxy
  Signed -->|"B1 cookie, bearer, roster"| Proxy
  Modified -->|"B1 JSON / frame không tin cậy"| Proxy
  Proxy --> Http
  Proxy --> Ws
  Http --> Jwt
  Ws --> Jwt
  Jwt --> Ownership
  Ownership -->|"B2 JOIN và ACK, ý định đã gác"| World
  Ownership --> Repo
  World -->|"B3 X/Y và thế hệ runtime"| Save
  Save --> Repo
  Repo -->|"B4 SQL tham số và giao dịch"| Db
  Operator -->|"B5 cấu hình/khởi chạy"| Local
  Operator -->|"B5 migration có phiên bản"| Data
  World -->|"Snapshot/events"| Ws
```

| Ranh giới | Dữ liệu được chấp nhận và căn cứ |
| --- | --- |
| B1 · trình duyệt/proxy → HTTP/WS | JSON, headers, token, cookies, Character ID và frame đều là dữ liệu đầu vào. POST và upgrade auth yêu cầu Origin chính xác. HTTP giới hạn body/header, WS chọn subprotocol tường minh. Cookie chỉ phục vụ refresh và bearer chỉ có quyền sau khi kiểm chữ ký và DB. TLS ứng dụng dự kiến kết thúc ở proxy, DB local dùng transport riêng. |
| B2 · danh tính → controller/runtime | Server dùng cặp account/session đã kiểm, quyền sở hữu DB, entry đang hiện hành, lease và ACK khớp snapshot. Sequence/action được gác theo controller. Character ID client cung cấp chỉ chọn bản ghi cần kiểm. |
| B3 · runtime → scheduler | Scheduler nhận projection từ GameWorld, kiểm tọa độ hợp lệ, owner/version/map và thế hệ. Finalization tiếp tục dưới quyền server khi controller đã mất. |
| B4 · repository → DB | SQL tham số, schema identifier có allowlist và search path tường minh, role local tách test/dev. Constraint, transaction và CAS chặn ghi mâu thuẫn. Role dev hiện sở hữu đối tượng trong DB, do đó biên quyền tối thiểu cho triển khai còn mở. |
| B5 · vận hành → code/config | Operator cấp cấu hình server, origin, bind, khóa ký và role. Giá trị `VITE_*` là công khai. Trình launcher chạy server và Vite có vòng đời riêng. Profile test phát sinh schema cô lập. Bản build và DB tại đích triển khai cần xác minh độc lập. |

## STRIDE

| Nhóm | Đe dọa ưu tiên | Kiểm soát đã xác định | Phần còn mở |
| --- | --- | --- | --- |
| S · giả mạo | Mạo danh account, cookie/JWT bị lấy cắp, session cũ | Argon2id, HS256 xác minh chặt, check DB, cookie HttpOnly/Strict, rotation, lease | Bearer có thể dùng bởi bên giữ token còn hợp lệ. MFA, khôi phục và quản trị phiên là quyết định sản phẩm. |
| T · sửa đổi | Character ID của account khác, giả mạo state, input replay, checkpoint sai | SQL scoped owner, schema input, ACK/sequence/action id, server tick, CAS/fence | Cần kiểm hồi quy bất biến ở chế độ triển khai và khi đổi proxy/role. |
| R · phủ nhận | Khó nối sự kiện login/refresh/revoke với một phiên điều tra | Request ID, mã 5xx, metrics tài nguyên và finalization | Thiếu audit log định danh có chính sách redaction và lưu giữ. |
| I · lộ thông tin | Phân biệt định danh đã tồn tại, bundle/log chứa credential, transport DB | Lỗi login chung, dummy verify, DTO, no-store, log tối thiểu, scan literal cục bộ | Đăng ký có khác biệt phản hồi. CORS/headers ở edge và TLS DB từ xa chưa xác minh. |
| D · từ chối dịch vụ | Bão request/upgrade, hash/DB bị chặn, reader chậm, retention backlog | Hạn process-local, deadline, heartbeat, backpressure và bounded pool/job | Hạn theo peer khó phân biệt người dùng sau proxy, cần thử failure budget và fairness tại edge. |
| E · nâng quyền | Vượt AUTH/JOIN/ACK, stale completion, DB runtime có DDL | Phân pha, context/generation, account/session SQL, role test riêng | Runtime DB đang dùng owner local. Kiến trúc nhiều tiến trình nằm ngoài phase. |

Tham chiếu phân loại và hướng rà soát. [Microsoft STRIDE](https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool-threats) · [OWASP WebSocket Security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html) · [JWT BCP RFC 8725](https://www.rfc-editor.org/rfc/rfc8725.html)


## Phase 3.7B

B1 có thêm profile proxy một hop. Backend chỉ dùng IP do trusted proxy xác nhận khi peer, proof và scheme khớp. B4 có đường runtime/migrator tách role, kiểm ledger ở startup và yêu cầu TLS khi DB ngoài loopback. DFD giữ các luồng hiện hành. [Proxy và TLS](DEPLOYMENT_SECURITY_PROFILE.md) · [Quyền DB](DATABASE_PRIVILEGES.md)

## Cập nhật ranh giới Phase 3.7C

B1 kết thúc TLS tại Vite trong fixture. Peer socket tại proxy được dùng để kiểm quota theo source. B4 có phiên PostgreSQL xác minh chứng chỉ ở loopback, tách role runtime, migrator và driver fault. B5 có event schema với UUID tương quan và đầu ghi hữu hạn. Mất sink hoặc process có thể làm mất event, và tài nguyên hash, admission, DB vẫn chia sẻ toàn process. [Topology](INTEGRATED_SECURITY_TESTING.md) · [Logging](SECURITY_OBSERVABILITY.md)
