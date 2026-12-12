# Phase 3.7C · Sự kiện bảo mật

Backend ghi JSON Lines vào stderr. Worker riêng ghi stderr vì descriptor chuẩn có thể ghi đồng bộ trên Windows. Callback từ HTTP, WebSocket và vòng đời lưu chỉ kiểm ngân sách và xếp bản ghi. Worker nhận tối đa một batch chưa xác nhận. Các đường nhập liệu và tick không chờ I/O log.

| Trường | Giá trị |
| --- | --- |
| `event` | `security_event` hoặc `security_events_omitted` |
| `timestamp` | ISO 8601 UTC |
| `category`, `code` | Category đã định nghĩa và outcome do server chọn. Chuỗi code ngoài định dạng an toàn được thay bằng `UNKNOWN`. |
| `correlationId` | HTTP dùng UUID của `X-Request-Id`. WebSocket dùng UUID riêng của transport khi có lỗi sau upgrade. Lifecycle persistence và lỗi trước upgrade có thể thiếu ID. |
| `count` | Số bản ghi đã bỏ trong summary, cộng gộp theo process. |

Event cho lỗi xác thực, quota, lỗi refresh, logout, admission, tra cứu nhân vật không khả dụng, thu hồi controller, từ chối gameplay, CAS conflict, COMMIT chưa rõ, final save lỗi và shutdown chưa hoàn tất. `character_unavailable` giữ mã công khai chung, gồm trường hợp nhân vật vắng mặt hoặc ngoài quyền. HTTP log logout sau khi thu hồi phiên và trước khi gửi phản hồi.

Mỗi cửa sổ một giây nhận tối đa 32 event. Khi nghẽn hoặc còn một batch đang ghi, bỏ event mới và đếm gộp. Summary đi cùng batch có thể ghi tiếp theo. Mỗi cửa sổ sau lỗi sink có thể thiếu toàn bộ bằng chứng. Shutdown thử chuyển batch đang chờ trong tối đa 100 ms còn lại của deadline. Mất process có thể mất batch đang giữ. Schema chỉ nhận category, mã kết quả nội bộ và UUID tương quan do server tạo.

Hai regression kiểm schema, UUID, lọc dữ liệu mẫu, giới hạn batch và sink chậm/lỗi. Fixture tích hợp kiểm HTTP correlation, logout, thu hồi WebSocket và quét dữ liệu nhận ở stderr. [Kết quả tích hợp](INTEGRATED_SECURITY_TESTING.md)

Smoke ghi 36 event qua stderr, 6.214 byte và xác nhận correlation ID của phản hồi 401. Lượt churn 64 client xuất summary của 11 event bị bỏ. Kết quả shutdown thuộc báo cáo riêng với số projection xác nhận, tương đương và unresolved. [Smoke](../../benchmarks/results/phase37c/smoke-6/results.json) · [Fault và shutdown](../benchmarks/SECURITY_RELIABILITY.md)

GGD-SEC-07 có nguồn sự kiện process-local. Lưu tập trung, truy vấn lại, giữ log qua restart, chính sách retention và phân quyền truy cập vào collector vẫn mở.
