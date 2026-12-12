# Phase 3.7D · Xác minh trước chuyển PostgreSQL runtime

Baseline ngày 12/12/2026 trên Windows, checkout `dd552a9` cùng các thay đổi Phase 3 đã có trong working tree. Báo cáo này ghi các kiểm tra trước ranh giới phê duyệt DBA. [Runbook PostgreSQL](../security/DATABASE_PRIVILEGES.md#preflight-phase-37d-ngày-12122026)

| Cổng | Kết quả | Bằng chứng |
| --- | --- | --- |
| Health PostgreSQL persistent | PASS | 18.6, exit 0. |
| Checksum migration persistent | PASS | 6 đã áp dụng từ `001_accounts.sql` đến `006_reference_catalogs.sql`, 0 pending, exit 0. |
| Schema persistent | PASS | 7 bảng nghiệp vụ, 51 cột, ledger riêng. Có 5 account, 5 character, 5 stats và 0 character thiếu account hoặc stats. |
| Typecheck và Vite build | PASS | Cả hai exit 0. |
| Test thường | PASS | 180/180, 0 fail, 0 skip. |
| PostgreSQL/WebSocket | PASS | 53/53 runner item, 0 fail, 0 skip. Chạy nối tiếp trên `ggd_test`. Hậu kiểm thấy 0 schema fixture, 0 phiên khác. |
| npm audit | PASS | Registry trả 0 advisory ở cả năm mức. |
| Runtime restricted trên `ggd_dev` | FAIL | Runtime đang là owner, guard trả `RUNTIME_PRIVILEGES`. Giữ GGD-SEC-02 mở. |
| Backup/restore và hậu kiểm quyền sau chuyển | NOT RUN | DBA cần phê duyệt và thực hiện chuyển. |
| Hai lượt burst gốc Phase 3.7C | FAIL | Hai file failure còn nguyên, mỗi file ghi phản hồi `DB_BUSY` làm hỏng assertion `AUTH_HASH_BUSY`. |
| Tái hiện burst, xác minh nguyên nhân và regression Phase 3.7D | NOT RUN | Chờ chuyển persistent theo thứ tự của brief. |
| Xóa ba thư mục fixture còn lại | NOT RUN | Đã kiểm đường dẫn và trạng thái PostgreSQL chỉ đọc. Kiểm handle và xóa vẫn chờ. |
| Compact PvP 8 và 64 qua topology hardened, browser thật Phase 3.7D | NOT RUN | Log, kết quả browser và soak Phase 3.7C được giữ riêng. |

## Bằng chứng và lệnh chạy

Log từng lệnh baseline nằm tại `benchmarks/results/phase37d/baseline-1/` trong checkout. Thứ tự chạy dưới đây dùng cấu hình hiện tại, với `TEST_DATABASE_URL` trỏ tới database local riêng `ggd_test`.

```powershell
npm.cmd run db:health
npm.cmd run db:migrate:status
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:db
npm.cmd audit
```

Sau khi chuyển, chạy suite database với cấu hình test riêng có quyền tạo schema fixture. Giữ role test tách khỏi runtime `ggd_dev`. [Cấu hình DB](../../src/server/db/config.ts) · [CLI](../../src/server/db/cli.ts) · [Bộ xác minh checksum](../../src/server/db/migrations.ts)

Hai kết quả riêng được giữ tại [fault-1](../../benchmarks/results/phase37c/fault-1/saturation/saturation-8-1.failure.json) và [fault-2](../../benchmarks/results/phase37c/fault-2/saturation/saturation-8-1.failure.json). Kết quả [login giãn lịch](../../benchmarks/results/phase37c/fault-3/saturation/saturation-8-1.json) thuộc workload chẩn đoán riêng. Mã nguồn dùng `DB_BUSY` cho cổng tài nguyên DB và `AUTH_HASH_BUSY` cho cổng hàng đợi hash; rà mã nguồn và hai assertion cũ vẫn cần được nối với số liệu tái hiện trước khi kết luận về fairness hoặc sửa harness. [Runner](../../scripts/benchmark/authenticated-websocket.mjs) · [Báo cáo Phase 3.7C](SECURITY_RELIABILITY.md)

## Kiểm kê fixture chỉ đọc

Ba thư mục dưới đây có cây `data` và `postgres.log` theo cấu trúc runner restricted. Owner ACL của cả ba là tài khoản Windows hiện tại. `pg_ctl status` báo không có PostgreSQL đang chạy ở cả ba datadir, các cổng tương ứng không có listener khi kiểm. Dịch vụ PostgreSQL persistent tiếp tục chạy trên 5432. File PID trong `6G8Mfo` còn trên đĩa.

| Đường dẫn tuyệt đối | Cổng đọc từ `postmaster.opts` |
| --- | --- |
| `C:\Users\LENOVO\AppData\Local\Temp\ggd-restricted-6G8Mfo` | 58738 |
| `C:\Users\LENOVO\AppData\Local\Temp\ggd-restricted-FgOEZ1` | 59993 |
| `C:\Users\LENOVO\AppData\Local\Temp\ggd-restricted-PM51Lq` | 56162 |

Raw artifact benchmark vẫn ở `benchmarks/results/phase37c/`. Chưa xác nhận tương ứng từng datadir với manifest của từng lượt và chưa kiểm mọi handle file. Cả ba đường dẫn vẫn tồn tại.
