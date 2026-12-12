# Quyền PostgreSQL cho runtime và migrator

Phase 3.7B kiểm role thực trong một cluster PostgreSQL 18.6 tạm trên loopback. Cluster, database và role fixture được tạo riêng và dọn sau lượt chạy. `ggd_dev` hiện hữu vẫn dùng thông tin đăng nhập trước đó. Việc chuyển runtime sang role mới chờ quản trị viên thực hiện.

| Cấp | Migrator | Runtime |
| --- | --- | --- |
| Database và schema | Sở hữu đích, chạy DDL/ledger. | CONNECT database và USAGE schema. Profile yêu cầu quyền CREATE hiệu lực ở database/schema bằng false. |
| `accounts` | Sở hữu. | SELECT cho truy vấn hiện tại, INSERT bốn cột đầu vào, UPDATE `updated_at` để đọc có row lock. |
| `auth_sessions` | Sở hữu. | SELECT, INSERT định danh/hash/hạn, UPDATE digest và trạng thái revoke. |
| `character_classes`, `realms`, `maps` | Sở hữu. | SELECT cùng quyền UPDATE tối thiểu trên `description`/hai cột `name` để hỗ trợ `FOR SHARE`. |
| `characters` | Sở hữu. | SELECT, INSERT theo projection và UPDATE X/Y/version/updated_at qua CAS của ứng dụng. |
| `character_stats` | Sở hữu. | SELECT và INSERT các cột khi tạo nhân vật. |
| `schema_migrations` | Sở hữu. | SELECT ba cột version/name/checksum, không ghi. |

PostgreSQL yêu cầu UPDATE ít nhất một cột của mỗi bảng đọc với row-lock clause. Các cột metadata được cấp vẫn có thể ghi từ một kết nối SQL nắm credential runtime. Bảo toàn khóa hàng hiện tại và tránh cấp quyền vào account status, owner, map mechanics hoặc realm limits. SQL role không phải lớp cách ly theo từng nhân vật nếu credential DB bị lấy cắp. Kiểm chủ ở repository và lớp API/WS. [PostgreSQL SELECT](https://www.postgresql.org/docs/18/sql-select.html) · [GRANT](https://www.postgresql.org/docs/18/sql-grant.html)

Fixture xác nhận DDL tạo/sửa bảng, TRUNCATE, UPDATE ledger và SET ROLE sang owner đều bị từ chối. Metadata xác nhận runtime không có quyền xóa bảng, cập nhật status account hoặc đổi owner character. Role hạn chế vẫn chạy đăng ký, đăng nhập, refresh, roster/detail, tạo nhân vật và stats, AUTH/JOIN/ACK, revoke, final CAS và khóa đọc để xác nhận checkpoint. [Fixture code](../../scripts/benchmark/restricted-runtime.mjs) · [Kết quả chạy lại](../../benchmarks/results/phase37b/restricted-final/results.json)

## Phase 3.7B.1 · Runbook chuyển runtime trên `ggd_dev`

**Chờ DBA phê duyệt và chạy.** Kiểm tra chỉ đọc trên `127.0.0.1:5432/ggd_dev` cho thấy PostgreSQL 18.6, login hiện tại `ggd_dev` sở hữu database và cả tám bảng trong `public`. Owner của schema là `pg_database_owner`. Role `ggd_dev` có quyền hiệu lực CREATE trên database và schema, không có membership tường minh hay cờ quyền quản trị cao. Role dự kiến `ggd_runtime` chưa tồn tại. `PUBLIC` có CONNECT/TEMP trên database và USAGE trên schema, không có CREATE ở hai cấp. Không tìm thấy default ACL tùy chỉnh cho cấp mặc định hoặc schema `public` trong database này. Migration status xác nhận sáu file đã khớp checksum, 0 pending, 7 bảng nghiệp vụ và 51 cột. Kiểm tra ban đầu thấy 5 account, 5 character và 5 stats. Hãy lấy baseline mới sau khi dừng ứng dụng vì số liệu có thể đổi. Chưa có thay đổi role, ACL hoặc credential trên database persistent trong lượt lập hướng dẫn này.

### 1. Dừng GGD và sao lưu

1. Chốt maintenance window và yêu cầu người chơi thoát. Trong terminal chạy GGD, bấm Ctrl+C một lần và đợi log `game_server_shutdown`, process thoát, `persistence.unresolved = 0` và không còn DB connection/waiter của GGD. Nếu shutdown lỗi hoặc có save chưa xác nhận, dừng runbook để xử lý. Giữ dịch vụ PostgreSQL hoạt động. Chạy truy vấn session ở bước 2 và xác minh không còn writer GGD.
2. Lưu bản sao `.env.local` và dump vào thư mục riêng chỉ account quản trị truy cập, ngoài Git. Tệp dump có password hash và refresh digest. Giữ nguyên các thiết lập owner/ACL khi backup để khôi phục được cấu trúc thật.
3. Trong pgAdmin 4, trên đúng node database **ggd_dev**, chọn **Backup…** → format **Custom**, chọn tệp riêng và sao lưu toàn database. Hoặc dùng PowerShell như bên dưới. `-W` mở prompt. Kiểm exit code từng lệnh. Thẩm định phục hồi vào DB scratch trên cluster cô lập trước khi chấp thuận chuyển. Khi diễn tập restore, chỉ định tên DB scratch đã kiểm, bỏ `--create` và `--clean` để không tạo hoặc xóa đối tượng trên đích persistent. [pgAdmin Backup](https://www.pgadmin.org/docs/pgadmin4/latest/backup_dialog.html) · [pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html) · [pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html)

```powershell
Set-Location 'D:/Chest/Project/WQL/WQL'
$pgBin = 'C:/Program Files/PostgreSQL/18/bin'
$ggdBackupDir = Join-Path $env:LOCALAPPDATA ('GGD/private-backup/' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
# Xác nhận ACL của thư mục cha trước khi sao chép bí mật vào đây.
New-Item -ItemType Directory -Path $ggdBackupDir -ErrorAction Stop | Out-Null
Copy-Item -LiteralPath '.env.local' -Destination (Join-Path $ggdBackupDir 'env.local.before') -ErrorAction Stop
$ggdDump = Join-Path $ggdBackupDir 'ggd_dev.dump'
& "$pgBin/pg_dump.exe" -W -h 127.0.0.1 -p 5432 -U ggd_dev -d ggd_dev -Fc -f $ggdDump
if ($LASTEXITCODE -ne 0) { throw 'Backup ggd_dev failed' }
& "$pgBin/pg_restore.exe" --list $ggdDump | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Invalid backup archive' }
Get-FileHash -LiteralPath $ggdDump -Algorithm SHA256
```

### 2. Preflight chỉ đọc và chốt mốc dữ liệu

Mở Query Tool trên **ggd_dev** hoặc dùng `psql -X -W -h 127.0.0.1 -p 5432 -U ggd_dev -d ggd_dev`. Lưu kết quả SQL này cùng backup. Chạy lại phần số lượng và SHA-256 sau chuyển. Truy vấn chỉ trả số lượng và checksum tổng hợp, không trả từng hàng hoặc giá trị bí mật. Các chuỗi được sắp xếp theo khóa và timezone cố định để đối chiếu cùng môi trường.

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';

SELECT current_database() AS db, current_user AS login,
       pg_get_userbyid(d.datdba) AS database_owner,
       pg_get_userbyid(n.nspowner) AS public_owner,
       current_setting('server_version') AS postgres
FROM pg_database d CROSS JOIN pg_namespace n
WHERE d.datname = current_database() AND n.nspname = 'public';

SELECT usename, application_name, state, count(*) AS sessions
FROM pg_stat_activity
WHERE datname = current_database() AND pid <> pg_backend_pid()
GROUP BY 1, 2, 3;

SELECT r.rolname, r.rolcanlogin, r.rolsuper, r.rolinherit, r.rolcreatedb,
       r.rolcreaterole, r.rolreplication, r.rolbypassrls,
       ARRAY(SELECT pg_get_userbyid(m.roleid) FROM pg_auth_members m
             WHERE m.member = r.oid ORDER BY 1) AS member_of,
       has_database_privilege(r.oid, current_database(), 'CONNECT') AS can_connect,
       has_database_privilege(r.oid, current_database(), 'CREATE') AS create_in_db,
       has_schema_privilege(r.oid, 'public', 'USAGE') AS use_public,
       has_schema_privilege(r.oid, 'public', 'CREATE') AS create_in_public
FROM pg_roles r WHERE r.rolname IN ('ggd_dev', 'ggd_runtime') ORDER BY 1;

SELECT 'database' AS scope, a.privilege_type
FROM pg_database d CROSS JOIN LATERAL
  aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
WHERE d.datname = current_database() AND a.grantee = 0
UNION ALL
SELECT 'public schema', a.privilege_type
FROM pg_namespace n CROSS JOIN LATERAL
  aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
WHERE n.nspname = 'public' AND a.grantee = 0;

SELECT pg_get_userbyid(d.defaclrole) AS grantor_role,
       coalesce(n.nspname, '(database default)') AS scope,
       d.defaclobjtype, a.grantee::regrole AS grantee, a.privilege_type
FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
CROSS JOIN LATERAL aclexplode(d.defaclacl) a
WHERE d.defaclnamespace = 0 OR n.nspname = 'public';

SELECT c.relname, pg_get_userbyid(c.relowner) AS owner, count(a.attnum) AS columns
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
GROUP BY c.oid ORDER BY c.relname;

SELECT count(DISTINCT table_name) AS business_tables, count(*) AS business_columns
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name IN
  ('accounts', 'auth_sessions', 'character_classes', 'character_stats', 'characters', 'maps', 'realms');
SELECT version, name, checksum FROM public.schema_migrations ORDER BY version;

SELECT 'accounts' AS relation, count(*) AS rows,
       encode(sha256(convert_to(coalesce(string_agg(to_jsonb(a)::text, E'\n' ORDER BY a.id), ''), 'UTF8')), 'hex') AS content_sha256
FROM public.accounts a
UNION ALL
SELECT 'characters', count(*),
       encode(sha256(convert_to(coalesce(string_agg(to_jsonb(c)::text, E'\n' ORDER BY c.id), ''), 'UTF8')), 'hex')
FROM public.characters c
UNION ALL
SELECT 'character_stats', count(*),
       encode(sha256(convert_to(coalesce(string_agg(to_jsonb(s)::text, E'\n' ORDER BY s.character_id), ''), 'UTF8')), 'hex')
FROM public.character_stats s;

SELECT count(*) FILTER (WHERE a.id IS NULL) AS characters_without_account,
       count(*) FILTER (WHERE s.character_id IS NULL) AS characters_without_stats
FROM public.characters c
LEFT JOIN public.accounts a ON a.id = c.account_id
LEFT JOIN public.character_stats s ON s.character_id = c.id;
ROLLBACK;
```

Dừng nếu đích, owner, migration hoặc ACL lệch so với mốc đã duyệt. Trước khi provision, `ggd_runtime` phải vắng mặt. Nếu tên đã có, DBA xác minh nguồn gốc và chọn một login mới, đồng thời thống nhất tên thay thế ở mọi bước. Không dùng lại role chỉ vì cùng tên. Quyền TEMP mặc định chỉ liên quan schema tạm nên không cần thu hồi quyền PUBLIC cho lần chuyển này.

### 3. Tạo login và chạy grant đã kiểm

**Ranh giới phê duyệt.** Các thao tác sau thay đổi role ở cấp PostgreSQL và ACL trên `ggd_dev`. Chỉ DBA được duyệt chạy. **Giữ `ggd_dev` làm migrator** vì role này sở hữu database, bảng và ledger hiện tại. Thay đổi là đưa ứng dụng sang login mới, giữ nguyên ownership. `ggd_dev` hiện không có CREATEROLE nên bước tạo login phải dùng DBA, còn bước grant chạy bằng owner `ggd_dev`. Không thêm membership giữa hai role.

Trong Query Tool dùng kết nối DBA tới `ggd_dev`, hoặc mở `psql` với tên admin và `-W`. Chạy SQL tạo role ở trạng thái NOLOGIN.

```sql
DO $provision$
BEGIN
  IF current_database() <> 'ggd_dev' THEN
    RAISE EXCEPTION 'Expected ggd_dev';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ggd_runtime') THEN
    RAISE EXCEPTION 'Expected a new role ggd_runtime';
  END IF;
  CREATE ROLE ggd_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOINHERIT NOREPLICATION NOBYPASSRLS;
END
$provision$;
```

Trong **PSQL Tool** hoặc psql của DBA đang kết nối `ggd_dev`, đặt password theo prompt rồi bật LOGIN. Nếu dùng pgAdmin GUI để đặt password, mở **Login/Group Roles → ggd_runtime → Properties → Definition**, nhập mật khẩu và lưu, sau đó mới chạy `ALTER ROLE`. Không dán mật khẩu vào Query Tool hoặc câu lệnh shell.

```sql
SET password_encryption = 'scram-sha-256';
\password ggd_runtime
ALTER ROLE ggd_runtime LOGIN;
```

Chạy **nguyên file** [grant-runtime.sql](../../scripts/db/grant-runtime.sql) để dùng đúng allowlist cột và các guard của fixture. File dùng `\gset` và `\if`, nên chạy bằng psql thay vì paste vào Query Tool. Lệnh PowerShell bên dưới đăng nhập dưới owner hiện tại. Có thể dùng PSQL Tool thay thế bằng ba dòng `\set expected_db ggd_dev`, `\set runtime ggd_runtime`, `\set schema_name public` và `\i 'D:/Chest/Project/WQL/WQL/scripts/db/grant-runtime.sql'` nếu tool đọc được file trên máy chạy psql.

```powershell
& "$pgBin/psql.exe" -X -W -h 127.0.0.1 -p 5432 -U ggd_dev -d ggd_dev -v expected_db=ggd_dev -v runtime=ggd_runtime -v schema_name=public -f 'scripts/db/grant-runtime.sql'
if ($LASTEXITCODE -ne 0) { throw 'Runtime grants failed. Do not switch application credentials.' }
```

Script cấp CONNECT/USAGE và quyền trên tám bảng đúng ma trận ở đầu tài liệu, trong một giao dịch. Nếu guard từ chối, kiểm lại đích, owner, membership và quyền hiệu lực. Các grant không thay default ACL hoặc quyền của role khác. Đặt cột UPDATE hỗ trợ row lock như trong script, vì bỏ chúng sẽ làm hỏng các truy vấn `FOR SHARE`.

### 4. Chuyển `.env.local` và kiểm migration

Sửa tệp ignored bằng editor trên máy. Thay placeholder bằng mật khẩu đã percent-encode riêng từng thành phần URL. Hai URL dùng **cùng hostname, port, database**, nhưng khác role. Giữ nguyên mật khẩu của owner đang hoạt động, JWT, Origin, profile và cấu hình test. Phiên terminal không được có biến môi trường cũ ghi đè file. Có thể kiểm sự tồn tại của biến theo tên, tránh in giá trị. `DB_TLS=disable` khớp cấu hình loopback hiện tại. Khi chuyển sang DB ngoài loopback, dùng `DB_TLS=verify-full` và tùy chọn `DB_TLS_CA_FILE` cho CA nội bộ.

```dotenv
DATABASE_URL=postgresql://ggd_runtime:REPLACE_RUNTIME_PASSWORD_URLENCODED@127.0.0.1:5432/ggd_dev
MIGRATION_DATABASE_URL=postgresql://ggd_dev:REPLACE_EXISTING_OWNER_PASSWORD_URLENCODED@127.0.0.1:5432/ggd_dev
DB_REQUIRE_RESTRICTED_RUNTIME=true
DB_TLS=disable
```

Hiện workspace đã bật `AUTH_ENABLED=true` và `VITE_WS_AUTH=true`. Startup chỉ kiểm runtime guard khi bật auth. CLI health/status đọc `DATABASE_URL`. Chỉ lệnh migrate đọc `MIGRATION_DATABASE_URL` và kiểm quyền migrator. Không cần chạy migrate trong lần chuyển đã có đủ sáu file.

```powershell
# Chạy trong terminal riêng cho GGD. In tên biến override, không in giá trị.
$ggdDbKeys = 'DATABASE_URL', 'MIGRATION_DATABASE_URL', 'DB_REQUIRE_RESTRICTED_RUNTIME', 'DB_TLS', 'DB_TLS_CA_FILE'
Get-ChildItem Env: | Where-Object { $_.Name -in $ggdDbKeys } | Select-Object -ExpandProperty Name
# Cho phép .env.local điều khiển năm biến DB trong terminal này.
foreach ($key in $ggdDbKeys) { Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue }
npm.cmd run db:health
if ($LASTEXITCODE -ne 0) { throw 'Runtime health failed' }
npm.cmd run db:migrate:status
if ($LASTEXITCODE -ne 0) { throw 'Migration status failed' }
```

Kỳ vọng PostgreSQL 18.6, đủ sáu migration từ `001_accounts.sql` đến `006_reference_catalogs.sql`, `pending: []`. Nếu có drift, pending hoặc lỗi quyền, giữ backend dừng và điều tra trước. Bảo quản migrator DSN ở nơi hạn chế truy cập. Có thể cấp riêng DSN này cho shell thực hiện migration vào lần sau để giảm credential trong môi trường worker.

### 5. Xác minh quyền âm và smoke

Mở kết nối **riêng dưới `ggd_runtime`** vào `ggd_dev`. Chạy kiểm catalog dưới đây. Mọi cột nhóm `can_*` phải true, mọi cột nhóm `denied_*` phải true. Cách này kiểm quyền nguy hiểm trên persistent bằng catalog. Các lệnh DDL/role thực sự bị từ chối đã có bằng chứng từ fixture, nên không thử ALTER/DROP/TRUNCATE/ghi ledger trên database thật.

```sql
BEGIN READ ONLY;
SELECT current_database() AS db, current_user AS runtime_login,
       has_database_privilege(current_database(), 'CONNECT') AS can_connect,
       has_schema_privilege('public', 'USAGE') AS can_use_schema,
       has_table_privilege('public.characters', 'SELECT') AS can_read_characters,
       has_column_privilege('public.characters', 'saved_x', 'UPDATE') AS can_write_checkpoint,
       has_column_privilege('public.schema_migrations', 'checksum', 'SELECT') AS can_read_checksum,
       NOT has_database_privilege(current_database(), 'CREATE') AS denied_create_schema,
       NOT has_schema_privilege('public', 'CREATE') AS denied_create_object,
       NOT pg_has_role(current_user, 'ggd_dev', 'MEMBER') AS denied_owner_membership,
       NOT pg_has_role(current_user, 'ggd_dev', 'SET') AS denied_set_owner,
       NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member =
                   (SELECT oid FROM pg_roles WHERE rolname = current_user)) AS denied_role_inheritance,
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user
                   AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) AS denied_admin_attributes,
       NOT EXISTS (
         SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND pg_has_role(c.relowner, 'MEMBER')
       ) AS denied_object_ownership,
       NOT EXISTS (
         SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname IN
           ('accounts', 'auth_sessions', 'character_classes', 'character_stats', 'characters', 'maps', 'realms', 'schema_migrations')
           AND has_table_privilege(c.oid, 'DELETE,TRUNCATE')
       ) AS denied_delete_truncate,
       NOT has_table_privilege('public.schema_migrations', 'INSERT,UPDATE,DELETE,TRUNCATE')
         AND NOT has_any_column_privilege('public.schema_migrations', 'INSERT,UPDATE') AS denied_ledger_write,
       NOT has_column_privilege('public.accounts', 'status', 'UPDATE') AS denied_account_status_write,
       NOT has_column_privilege('public.characters', 'account_id', 'UPDATE') AS denied_character_owner_write;
ROLLBACK;
```

1. Chạy lại mốc SHA-256/số lượng ở bước 2 bằng owner. Ba hash và số lượng phải khớp với mốc sau khi dừng, sáu checksum migration phải khớp và hai số orphan bằng 0. Nếu đã giữ cửa sổ không writer mà kết quả lệch, dừng trước khi mở chơi.
2. Chạy `npm.cmd run dev`, chờ backend báo listen với guard bật. Xác nhận qua `pg_stat_activity` rằng `application_name = 'ggd_database'` dùng `ggd_runtime`, chứ không phải `ggd_dev`. Mở Welcome bằng profile trình duyệt tạm không có cookie và thử offline. Khi cần smoke auth thật và đã được duyệt ghi **chỉ bảng phiên**, dùng account thử có sẵn, đăng nhập tạo phiên mới, đọc roster/thông tin nhân vật và logout đúng phiên thử. Phần này ghi vào `auth_sessions`, không cần sửa account hoặc character. So lại mốc dữ liệu trước khi mở cho người chơi.
3. Chạy full smoke trong cluster disposable riêng. Kiểm đăng ký/login/refresh, catalog, tạo nhân vật và stats, roster/detail, AUTH/JOIN/ACK, input, revoke, graceful shutdown, final CAS và recovery. Dùng fixture dưới đây. Không đăng ký, tạo nhân vật, thử ghi checkpoint hoặc di chuyển nhân vật có sẵn chỉ để nghiệm thu persistent.

```powershell
node scripts/benchmark/restricted-runtime.mjs benchmarks/results/phase37b1/restricted-runtime
```

### 6. Rollback và đóng GGD-SEC-02

- Khi có lỗi startup, quyền hoặc integrity, giữ người chơi ngoài hệ thống. Dừng thử nghiệm có drain và sao lưu log đã redaction. Phục hồi **bản `.env.local` trước chuyển** từ thư mục riêng, gồm trạng thái cũ của `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `DB_REQUIRE_RESTRICTED_RUNTIME` và TLS. Chạy lại health/status, khởi động lại và đối chiếu số lượng/hash. Kết quả rollback dùng quyền owner phải tiếp tục ghi GGD-SEC-02 đang mở.
- Sau khi xác nhận không có kết nối dùng `ggd_runtime`, DBA có thể phê duyệt riêng việc đặt `ALTER ROLE ggd_runtime NOLOGIN` hoặc thu hồi đúng grant đã cấp tại `ggd_dev`. Giữ nguyên owner, sáu migration và dữ liệu. Bản backup dùng cho diễn tập phục hồi hoặc quy trình sự cố riêng, không dùng để ghi đè `ggd_dev` trong rollback credential.
- **Chỉ đóng GGD-SEC-02 cho môi trường này** sau khi DBA xác nhận role tách biệt thật, guard trên persistent bật, quyền hiệu lực khớp, migration status 6/0 và số lượng/hash dữ liệu khớp, startup/smoke theo allowlist đạt, cùng full smoke cô lập đạt. Lưu kết quả chỉ đọc, bằng chứng runtime login, phiên bản/ledger, snapshot kiểm toàn vẹn và các gate fixture ở nơi riêng. Đánh giá quyền cấp dư ngoài `ggd_dev` theo quy trình DBA riêng nếu cluster còn database khác. [Danh mục phát hiện](SECURITY_FINDINGS.md#ggd-sec-02--kết-nối-runtime-dùng-role-sở-hữu-database)

## Kiểm lại runtime ngày 06/12/2026

Catalog chỉ đọc của `ggd_dev` xác nhận tiến trình vẫn kết nối bằng login owner, có CREATE trên DB và public, sở hữu tám bảng và chưa có `ggd_runtime`. Startup guard và DSN migrator chưa cấu hình trên persistent. GGD-SEC-02 tiếp tục xử lý theo quy trình DBA trong tài liệu này. Fixture 3.7C xác nhận role hạn chế, đọc checksum và xác minh TLS riêng. [Kết quả tích hợp](INTEGRATED_SECURITY_TESTING.md)

## Preflight Phase 3.7D ngày 12/12/2026

**FAIL ở cổng phân quyền persistent.** Kiểm tra chỉ đọc qua cấu hình hiện hành xác nhận PostgreSQL 18.6 tại `127.0.0.1:5432/ggd_dev`. Login runtime và chủ database cùng là `ggd_dev`. Chủ schema `public` là `pg_database_owner`. Login hiện tại sở hữu cả tám bảng, có CREATE ở hai cấp, có TRUNCATE trên cả tám bảng và có quyền ghi ledger. Role này không có membership tường minh hoặc CREATEROLE. `ggd_runtime` chưa tồn tại. `PUBLIC` có CONNECT/TEMP ở cấp database và USAGE ở schema. Truy vấn không thấy default ACL tùy chỉnh trong phạm vi kiểm tra.

`AUTH_ENABLED=true`, `MIGRATION_DATABASE_URL` và `DB_REQUIRE_RESTRICTED_RUNTIME` chưa đặt, phiên DB dùng mặc định TLS disable cho loopback. Chạy trực tiếp hàm kiểm quyền đọc catalog với login hiện tại trả `RUNTIME_PRIVILEGES`. Health và checksum **PASS**, schema có 7 bảng nghiệp vụ với 51 cột và 6 migration đã áp dụng, 0 pending. Câu SQL tại bước 2 chạy thành công, thấy 5 account, 5 character, 5 dòng stats và 0 orphan. Tạo lại mốc riêng sau khi dừng và drain backend để dùng cho đối chiếu sau chuyển.

DBA dùng [bước 1](#1-dừng-ggd-và-sao-lưu) đến [bước 6](#6-rollback-và-đóng-ggd-sec-02). Đã xác nhận `psql`, `pg_dump` và `pg_restore` có sẵn trong thư mục PostgreSQL 18 của runbook. Khi chạy thử restore trên cluster riêng, xác minh host, port và database scratch trước khi chạy, chuẩn bị các role owner mà archive tham chiếu trên cluster scratch, dùng `pg_restore --exit-on-error` và đối chiếu checksum cùng số lượng và hash của bước 2. Giữ mọi bản sao cấu hình và dump trong thư mục có ACL riêng. [pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html) · [pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html)

Sau khi chạy grant và trước khi mở truy cập, dùng chính login `ggd_runtime` để kiểm quyền hiệu lực trong giao dịch chỉ đọc. Kiểm `NOT pg_has_role(current_user, 'ggd_dev', 'USAGE')` cùng với `MEMBER` và `SET` ở bước 5. Chạy health/status qua DSN runtime trong terminal riêng không cấp DSN migrator để xác nhận đường kiểm checksum độc lập. Nếu dùng account thử hiện hữu và có phê duyệt ghi session, kiểm login, refresh, roster/detail và logout, rồi kiểm lại hash account/character/stats. Kiểm quyền sở hữu chéo, AUTH/JOIN/ACK, autosave, final save và restart với dữ liệu fixture dưới topology restricted. [Hàm kiểm quyền](../../src/server/db/runtimePrivileges.ts) · [Semantics quyền PostgreSQL 18](https://www.postgresql.org/docs/18/functions-info.html#FUNCTIONS-INFO-ACCESS-TABLE)

Backup/restore, provision và hậu kiểm runtime persistent đang chờ DBA. GGD-SEC-02 vẫn mở. [Baseline Phase 3.7D](../benchmarks/PHASE_3_FINAL_VERIFICATION.md)
