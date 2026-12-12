# Profile HTTPS/WSS và proxy tin cậy

| Môi trường | Cấu hình |
| --- | --- |
| Dev trực tiếp | Bind backend loopback. Origin HTTP chính xác, `AUTH_COOKIE_SECURE=false`, hai biến proxy để trống theo nghĩa chưa khai báo. Hạn mức gắn với peer chuẩn hóa, bỏ qua forward headers. |
| HTTPS qua một reverse proxy | Backend bind loopback. Origin HTTPS chính xác, `AUTH_COOKIE_SECURE=true`, đặt `AUTH_TRUSTED_PROXY_IP` bằng địa chỉ loopback nguồn của proxy và `AUTH_TRUSTED_PROXY_KEY` bằng key riêng base64url chính tắc từ 32 byte. Chỉ cho TLS endpoint và proxy tiếp xúc người dùng. |

Proxy ghi đè cả `X-Forwarded-For`, `X-Forwarded-Proto` và `X-GGD-Proxy-Auth` khi chuyển **HTTP và upgrade**. Forwarded-for chứa đúng một IP socket khách đã chuẩn hóa, không nối chuỗi nhận từ request. Scheme là HTTPS trong profile này. Proof chỉ dùng giữa các tiến trình, không đưa vào browser build hoặc log. Thiếu proof, sai peer hoặc scheme, IP lỗi, nhiều hop và địa chỉ scoped IPv6 bị từ chối khi bật proxy. IPv4-mapped IPv6 được quy về IPv4. Việc bật trust không cấp quyền account hoặc vào world: token, exact Origin, `/play`, subprotocol, JOIN và ACK vẫn bắt buộc. [Forwarded header và trust boundary](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Forwarded-For) · [Profile source](../../src/server/auth/proxy.ts)

Serve build tĩnh và proxy `/api/auth`, `/api/characters`, `/play` từ cùng origin. Khi không đặt `VITE_WS_URL`, client dùng WSS cùng origin trên trang HTTPS. Browser giữ cookie host-only, HttpOnly, SameSite=Strict và Secure theo profile. API đặt no-store, nosniff, DENY với framing, no-referrer. Trên frontend edge đặt CSP production phù hợp với script/style tĩnh và SVG nội tuyến, giới hạn `connect-src` vào origin HTTP/WSS đã duyệt, gồm `frame-ancestors 'none'` và `base-uri 'none'`. Cấp HSTS từ edge sau khi xác minh HTTPS và phạm vi hostname. Proxy cần giữ các ngưỡng body/header/deadline đã chốt, hỗ trợ Upgrade và chủ động dọn phiên chậm. Local dev không áp HSTS. [OWASP WebSocket Security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)

TLS hướng DB ngoài loopback bắt buộc verify-full. Có thể đặt file PEM CA nội bộ qua biến server-only. Tên host/chứng chỉ phải khớp. Local mặc định không dùng TLS DB.

Fixture HTTPS loopback sinh chứng chỉ sống ngắn, pin SPKI trong browser profile tạm và dùng Vite làm một hop HTTPS/WSS. CSP của fixture cho phép cách Vite dev đưa style vào DOM. Pin chỉ nằm trong cấu hình launcher test, không thay đổi xác minh chứng chỉ của app hoặc môi trường thật. Kết quả được ghi trong [báo cáo hardening](SECURITY_HARDENING.md). Topology reverse proxy production, TLS DB từ xa và HSTS staging vẫn cần xác minh riêng.

## Bằng chứng profile 3.7C

Fixture 3.7C kiểm cùng hợp đồng proxy với TLS đến PostgreSQL và role runtime hạn chế. Hai địa chỉ socket loopback của cùng host phục vụ kiểm quota tại edge. Chứng chỉ và private key sống ngắn, xác minh CA và IP SAN từ Node. HSTS và policy tại hostname triển khai vẫn thuộc cổng staging. [Topology và cổng](INTEGRATED_SECURITY_TESTING.md)
