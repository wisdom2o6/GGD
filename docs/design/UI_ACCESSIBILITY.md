# Khả năng tiếp cận giao diện WQL

WCAG 2.2 AA là mục tiêu tham chiếu cho các màn hình DOM, form và trình đơn. Phạm vi gồm điều hướng bàn phím và thông báo kết nối hiển thị ngoài Canvas. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

| Tiêu chí rà soát | Thiết kế và phép kiểm |
| --- | --- |
| 1.3.1, 1.3.5, 3.3.2 | Label thật, autocomplete cho định danh và mật khẩu, hướng dẫn và lỗi liên kết bằng `aria-describedby`. |
| 1.4.1, 1.4.3, 1.4.11 | Tên trạng thái bên cạnh màu, `aria-pressed` cho lựa chọn, viền và focus riêng. |
| 1.4.4, 1.4.10 | Form và roster xuống một cột ở màn hình hẹp. Dialog cho cuộn dọc khi thiếu chiều cao. |
| 2.1.1, 2.1.2, 2.4.3, 2.4.7, 2.4.11 | Tab từ Canvas đến HUD, viền focus thấy được, dialog native, khôi phục focus theo nút mở hoặc Canvas. |
| 3.1.1, 3.1.2 | Tài liệu có `lang=vi`, phụ đề tiếng Anh có `lang=en`. |
| 3.3.1, 3.3.8 | Lỗi trường có nội dung và `aria-invalid`. Cho dán, tự điền và xem mật khẩu. Submit bị chặn khi IME còn composition. |
| 4.1.2, 4.1.3 | Tên dialog và mô tả nối với nội dung. Trạng thái và lỗi dùng `status` và `alert`. Nội dung chi tiết cập nhật khi thông báo thực sự đổi. |

Giao diện tài khoản tắt hiệu ứng CSS theo `prefers-reduced-motion`. Hoạt ảnh combat trong Canvas đi theo runtime gameplay. Khi focus sang điều khiển DOM hoặc tab bị blur/ẩn, client xóa phím đang giữ và hàng đợi action, rồi gửi hướng 0 theo nhịp input hiện có.

Cây trợ năng, sự kiện bàn phím qua CDP và ảnh là các loại bằng chứng riêng. Kiểm bằng trình đọc màn hình, phát âm tiếng Việt, nghe live region, bộ gõ hệ điều hành, trình quản lý mật khẩu và kiểm tương phản trên toàn bộ nền hỗn hợp cần thực hiện riêng. Phần combat trên Canvas được đánh giá về ranh giới với điều khiển DOM. [Kết quả và giới hạn](../benchmarks/UI_ACCEPTANCE.md)
