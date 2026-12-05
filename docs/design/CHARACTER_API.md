# Character HTTP API Phase 3.4

Các route dùng `Authorization: Bearer <access-token>` và phiên PostgreSQL đang hoạt động. Tất cả response do handler trả đều có `Cache-Control: no-store`. POST cần `Origin` khớp chính xác origin cấu hình, body JSON UTF-8 tối đa 8 KiB và `Content-Type: application/json`. API dùng chung listener và giới hạn HTTP của Authentication.

| Method | Route | Thành công | Nội dung |
| --- | --- | --- | --- |
| GET | `/api/characters/classes` | 200 | Mảng `id`, `code`, `name`, `description`, `creationAvailable` |
| GET | `/api/characters/realms` | 200 | Mảng `id`, `code`, `name`, `rank`, `maxStage` |
| GET | `/api/characters` | 200 | Mảng tóm tắt nhân vật thuộc account, theo thứ tự tạo rồi ID |
| POST | `/api/characters` | 201 | Chi tiết nhân vật vừa tạo |
| GET | `/api/characters/:id` | 200 | Chi tiết nhân vật thuộc account |

Lấy `classId` từ mục có `creationAvailable: true`. Ví dụ dưới đây dùng ID minh họa.

GET roster trả thêm header `Character-Quota` khi profile tạo nhân vật được bật. Header chứa giới hạn thập phân nguyên dương từ profile server. Khi profile tắt, header vắng mặt và các mục class có `creationAvailable: false`. Mảng roster JSON giữ cấu trúc. Backend tiếp tục xét quota trong transaction POST. [Giao diện Phase 3.6B](CHARACTER_UI.md)

```json
{"name":"Vô Danh","classId":1}
```

POST chỉ nhận hai trường trên. Tóm tắt gồm `id`, `name`, `classId`, `realmId`, `realmStage`, `level`, `experience`. Chi tiết thêm `stats` với `baseHp`, `baseMp`, `baseAttack`, `baseDefense`, `criticalRate`, `criticalDamage`, `moveSpeed`. `experience`, `criticalRate` và `criticalDamage` là chuỗi thập phân. Lỗi có dạng `{"error":"CHARACTER_NOT_FOUND","requestId":"<uuid>"}`.

| HTTP | Trường hợp |
| --- | --- |
| 400 | Body hoặc tên sai, class không khả dụng |
| 401 | Bearer hoặc session không hợp lệ |
| 403 | Origin của POST không khớp |
| 404 | ID sai định dạng, thiếu hoặc thuộc account khác |
| 408, 413, 415 | Request quá hạn, body quá lớn hoặc sai media type |
| 409 | `CHARACTER_NAME_CONFLICT` hoặc `CHARACTER_QUOTA` |
| 429 | Vượt hạn mức POST theo account hoặc bảng rate limit bận |
| 503 | `CHARACTER_PROFILE_DISABLED`, `CHARACTER_PROFILE_INVALID`, `DB_BUSY`, `DATABASE_UNAVAILABLE` hoặc listener đang bận |

`CharacterClient` dùng chung `AuthClient`. GET nhận 401 thử refresh một lần và chỉ lặp trong cùng thế hệ danh tính. POST 401 kết thúc yêu cầu. UI Phase 3.6B xác minh chi tiết và giữ ID lựa chọn trong controller. Server đọc lại quyền trong JOIN. Với Vite dev, `/?characterDev=1` cung cấp `window.ggdCharacterDev` và `CharacterClient.select(id)` để kiểm thử admission. [Luồng vận hành](CHARACTER_MANAGEMENT.md)
