# GGD workspace

- Giữ nguyên hành vi của chế độ luyện tập offline khi thêm tính năng online.
- Đặt mã dùng chung có thể chạy trên Node.js và trình duyệt trong `src/shared`. Dùng phần mở rộng `.ts` cho import tương đối trong các module được Node.js chạy trực tiếp.
- Máy chủ quyết định vị trí và trạng thái online. Client gửi thao tác đã định nghĩa trong giao thức.
- Cập nhật `docs/NETWORK_PROTOCOL.md` khi thay đổi định dạng tin nhắn hoặc hành vi WebSocket.
- Chạy `npm run build` và `npm test` khi sửa gameplay, giao thức hoặc máy chủ.
- Chỉnh mã nguồn trong `src/`. `dist/` và `node_modules/` do công cụ tạo.
