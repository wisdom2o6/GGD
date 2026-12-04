# Nền PostgreSQL của GGD Phase 3.1

Phase 3.1 thêm lớp lưu trữ server-only, chạy độc lập với game. Các lệnh database và test mở kết nối riêng. Game vẫn chạy bằng trạng thái trong RAM, với protocol, loop 60 Hz, snapshot 20 Hz và giới hạn Phase 2.

**Nghiệm thu foundation local đạt.** Kiểm thử tích hợp, rollback, CAS và khôi phục bản dump trên PostgreSQL cài trực tiếp đều đạt. Lần thử giao diện trình duyệt bổ sung chưa có kết quả vì DevTools dừng lúc khởi tạo.

## Môi trường, công cụ và thư mục

Xác minh trên Windows x64, Node 24.11.1, TypeScript 7.0.2 và PostgreSQL **18.6**. PostgreSQL 18 là major dùng cho hướng dẫn local. Cụm xác minh chạy riêng trên 127.0.0.1:55431, SCRAM, với database dev/test/restore riêng. Máy có Docker CLI và Compose, còn daemon Docker chưa chạy. PostgreSQL cài trực tiếp đáp ứng công việc.

`pg@8.23.1` yêu cầu Node >=16. `@types/pg@8.23.1` dùng lúc typecheck. npm thêm 14 package khi cài driver và một package khi thêm kiểu. SQL trực tiếp giữ DDL học thuật, locking và CAS rõ ràng, với chi phí tự duy trì kiểu record và SQL. [Tài liệu driver](https://node-postgres.com/) · [Các major PostgreSQL được hỗ trợ](https://www.postgresql.org/support/versioning/).

| Vị trí | Trách nhiệm |
| --- | --- |
| `db/migrations/` | Sáu migration SQL, gồm seed. |
| `src/server/db/{config,database,migrations,cli}.ts` | Cấu hình, pool, transaction, migration và lệnh CLI. |
| `src/server/db/repositories.ts` | Kiểu hàng và repository account, session, catalog, character. |
| `tests/database/foundation.test.ts` | Kiểm thử thực, chạy riêng bằng `test:db`. |

## Thiết lập local và lệnh xác minh

Dùng PostgreSQL 18 cùng bộ CLI trong `C:\Program Files\PostgreSQL\18\bin`. Với service local, quản trị viên có thể chạy các lệnh sau trong `psql`. Dùng prompt `\password` để tránh đưa bí mật vào SQL.

```sql
CREATE ROLE ggd_dev LOGIN;
CREATE ROLE ggd_test LOGIN;
\password ggd_dev
\password ggd_test
CREATE DATABASE ggd_dev OWNER ggd_dev;
CREATE DATABASE ggd_test OWNER ggd_test;
```

Sao chép `.env.example` thành `.env.local`, đổi cổng theo cụm và mã hóa ký tự đặc biệt trong URL. Dùng DB UTF-8. Test chỉ nhận `TEST_DATABASE_URL` loopback có tên dạng `ggd_…test`, khác tên DB dev nếu URL dev có mặt. Suite xác minh tên DB thực rồi tạo và dọn từng schema ngẫu nhiên do lượt test sở hữu. Git bỏ qua file cấu hình bí mật và dump.

| Biến | Mặc định và giới hạn |
| --- | --- |
| `DATABASE_URL`, `TEST_DATABASE_URL` | Bắt buộc theo lệnh. URI có user, host, tên DB. Thiết lập Phase 3.1 dành cho local, TLS tắt và không nhận tùy chọn URL. |
| `DB_POOL_MAX` | 4, giới hạn 1–32. |
| `DB_QUEUE_MAX` | 8 thao tác chờ thêm, giới hạn 0–64. Vượt `max + queueMax` trả `DB_BUSY`. |
| `DB_CONNECTION_TIMEOUT_MS` | 2.000 ms, giới hạn 100–30.000, cho kết nối và chờ checkout. |
| `DB_IDLE_TIMEOUT_MS` | 10.000 ms, giới hạn 100–300.000. |
| `DB_STATEMENT_TIMEOUT_MS` | 5.000 ms, giới hạn 100–60.000 mỗi statement. Timeout transaction rảnh bằng hai lần ngưỡng. |

```powershell
npm.cmd run db:health
npm.cmd run db:migrate:status
npm.cmd run db:migrate
npm.cmd run test:db
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run benchmark:smoke -- --output benchmarks/results/phase31-smoke
```

CLI lọc lỗi và chỉ in thông tin phiên bản/migration. Khi `close()`, pool từ chối việc mới, đợi các thao tác đã nhận và đóng một lần. Transaction xác nhận lệnh COMMIT đã thực sự commit, rollback khi lỗi và trả kết nối trong `finally`. Nếu rollback lỗi thì loại kết nối. Cả pool lẫn repository không tự retry ghi.

## Migration và schema

`001_accounts` → `002_catalogs` → `003_auth_sessions` → `004_characters` → `005_character_stats` → `006_reference_catalogs`. Runner áp dụng phần pending trong một transaction, dưới advisory transaction lock. Cạnh tranh trả `MIGRATION_BUSY`. `schema_migrations` ghi thứ tự, tên, SHA-256 với newline LF chuẩn hóa và thời điểm áp dụng. Status đọc dưới cùng khóa và không tạo bảng. Lịch sử lệch checksum, tên hoặc thứ tự thì dừng. Viết migration mới khi thay đổi schema, với statement hỗ trợ transaction và để runner sở hữu BEGIN/COMMIT/ROLLBACK.

| Bảng nguồn | Cột | FK hoặc index chính |
| --- | ---: | --- |
| `accounts` | 7 | PK UUID, unique username/email |
| `character_classes` | 4 | PK INTEGER, unique code |
| `realms` | 5 | PK INTEGER, unique code/rank_order |
| `maps` | 7 | PK UUID, unique code |
| `auth_sessions` | 6 | `account_id → accounts.id`, index `auth_sessions_account_id_idx`, unique refresh hash |
| `characters` | 14 | FK `account_id → accounts.id`, `class_id → character_classes.id`, `realm_id → realms.id`, `map_id → maps.id`, index `characters_account_id_idx`, tên unique toàn hệ thống |
| `character_stats` | 8 | PK/FK `character_id → characters.id` |

**51 cột nguồn** được rà soát theo từng tên, kiểu, độ dài, precision, scale và mặc định trong [từ điển gốc](ACADEMIC_SOURCE_REFERENCE.md). Brief đếm 50, còn `characters` thực tế có 14 cột, gồm `created_at` và `updated_at`. Bảng kỹ thuật lịch sử nằm ngoài số đếm.

**Bổ sung trong Phase 3.1:** bắt buộc FK và các trường thiết yếu, gồm timestamp tạo/sửa, trạng thái account, mặc định số của character, rank/tầng tối đa, kích thước/trạng thái map và stats. Các cột như map code, mô tả class và revoked_at vẫn nullable. Sáu FK dùng `ON DELETE RESTRICT`. Level/tầng dương, experience/version không âm, tọa độ và tốc độ hữu hạn, tốc độ dương, crit rate trong khoảng 0–1 và crit damage trong khoảng 1–999,999 theo `NUMERIC(6,3)`. Đây là ràng buộc thêm để giữ projection hợp lệ, tách riêng khỏi nguồn học thuật.

**Chính sách danh tính tạm:** repository gấp hoa/thường ASCII cho username/email. Username dùng ASCII `[a-z0-9_]`, email dùng ASCII với dấu @ phân cách và dữ liệu canonical chữ thường. CHECK và UK dưới collation `"C"` bảo vệ cùng quy tắc khi ghi thẳng DB. Kiểm định dạng email đầy đủ thuộc Phase 3.2. Tên nhân vật chuẩn hóa NFC, collation `"C"` phân biệt hoa/thường, có CHECK chặn chuỗi rỗng/toàn space ASCII. UK toàn hệ thống. Chính sách ký tự và việc gấp hoa/thường tên nhân vật cần duyệt trước Character Management.

Seed ID 1–3 cho Kiếm Tu, Pháp Tu, Trận Sư và ID/rank 1–3 cho Luyện Khí, Trúc Cơ, Kim Đan, cả ba có 9 tầng. Seed `COMBAT_ARENA` có UUID cố định, 1280 × 720 đúng theo `WORLD_SIZE` của Phase 2 và được test đối chiếu. Lịch sử đảm bảo chạy lặp giữ tùy chỉnh catalog. Nếu lần áp dụng seed mới gặp khóa trùng, transaction rollback. Catalog chưa cấp quyền chơi hệ phái. Account/stats trong test là fixture.

## Repository, transaction và kiểu dữ liệu

- Account tạo từ dữ liệu nội bộ và tìm theo ID/username/email. Auth session tạo từ hash và hạn caller cung cấp, tìm/thu hồi theo session + account. Thu hồi lặp giữ timestamp đầu.
- Catalog liệt kê class/realm, tìm class/realm/map theo ID/code. Character tạo hàng chính và stats cùng transaction, khóa đọc realm khi kiểm tầng. Đọc/list theo account. Projection load kiểm tầng và bộ stats.
- `updatePosition` ghi hai tọa độ, `updated_at` và tăng version nguyên tử theo ID, account và expected version. Trả `updated` với version mới hoặc `conflict`. Hai writer cùng version chỉ một thắng. Quyền controller runtime thuộc pha sau.
- UUID là string. Kinh nghiệm `BIGINT` và crit `NUMERIC` đi qua chuỗi thập phân. `TIMESTAMPTZ` là `Date` đến mili giây, tọa độ `DOUBLE PRECISION` là number hữu hạn. JSON tương lai giữ số chính xác dạng chuỗi và xuất thời gian ISO UTC. Kiểu record chỉ có dữ liệu lưu trữ.

## Backup và restore phát triển

Dùng bộ CLI PostgreSQL 18, đặt file ở thư mục local riêng như `db/backups`, dùng password prompt hoặc `PGPASSFILE` ngoài repo. Chọn đích mới hoàn toàn. Ví dụ dùng role giám sát local có quyền tạo DB và đọc nguồn.

```powershell
$pg = 'C:/Program Files/PostgreSQL/18/bin'
$connection = @('-h', '127.0.0.1', '-p', '5432', '-U', 'postgres')
New-Item -ItemType Directory -Force db/backups | Out-Null
$source = 'ggd_dev'
$target = 'ggd_restore_' + [guid]::NewGuid().ToString('N')
$dump = "db/backups/$target.dump"
& "$pg/pg_dump.exe" @connection --format=custom --no-owner --no-acl --file=$dump --dbname=$source
if ($LASTEXITCODE) { throw 'pg_dump failed' }
& "$pg/createdb.exe" @connection $target
if ($LASTEXITCODE) { throw 'createdb failed' }
& "$pg/pg_restore.exe" @connection --exit-on-error --single-transaction --no-owner --no-acl --dbname=$target $dump
if ($LASTEXITCODE) { throw 'pg_restore failed' }
& "$pg/psql.exe" @connection -d $target -v ON_ERROR_STOP=1 -c 'SELECT version, name FROM schema_migrations ORDER BY version' -c 'SELECT id, name FROM character_classes ORDER BY id' -c 'SELECT name, max_stage FROM realms ORDER BY rank_order' -c 'SELECT code, width, height FROM maps'
```

Đối chiếu schema qua `information_schema.columns`, record fixture và nghiệm thử UK/FK riêng trong DB đích. Chỉ dọn đích sau khi xác nhận tên mới phát sinh. Với cụm local do mình tạo, dừng bằng `pg_ctl -D <data-directory> -m fast stop`. Đợt xác minh đã dump/restore vào hai DB dùng một lần, đối chiếu sáu migration và catalog, xác nhận cặp character/stats với experience `9007199254740993` và thử UK trên account.

## Kết quả và việc để pha sau

Trước triển khai ở HEAD `ffc22a6b3667344845cde793358b5f4d61d0bea2`, typecheck/build và 110/110 test đạt. Đã đối chiếu working tree bằng Git index khi shell thiếu `git.exe`, xác định các thay đổi tài liệu Phase 3.0 có sẵn. Sau triển khai, typecheck/build và 110/110 test đạt. PostgreSQL 18.6 thực chạy **8/8** test runner, **0 skip**. Đã kiểm migration mới/repeat, drift, khóa cạnh tranh, rollback, 51 cột, constraint/FK/index, seed, scope, precision, CAS, timeout và cleanup. Smoke 8 client chạy 7 kịch bản, **7/7 cleanup OK**, không lỗi client, tick khoảng 59,92–59,99 Hz. [Raw smoke](../../benchmarks/results/phase31-smoke/2026-12-04T14-51-25-632Z/summary.csv).

Khởi động entry point và join PvE/PvP đều thành công khi thiếu biến DB. Hồi quy offline tự động đạt. Lượt kiểm tra trình duyệt bổ sung bị chặn ở bước DevTools trên Chrome và Edge nên chưa có kết quả UI mới. Bản restore đã xác nhận 7 bảng, 51 cột và 6 FK. Sau test còn 0 schema tạm `ggd_it_*`. Đã dừng và xóa cụm kiểm thử dùng một lần trên cổng 55431. Service PostgreSQL cài sẵn vẫn chạy.

Chính sách token, hashing, rate limit và revocation thuộc Phase 3.2. Chỉ số ban đầu, hệ phái khả dụng, quota, spawn/realm thuộc Character Management. Ownership, grace, HP/MP, autosave và restart recovery thuộc tích hợp gameplay. Đợt smoke chỉ đo runtime gameplay hiện hành.
