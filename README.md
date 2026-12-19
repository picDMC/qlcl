# Hồ sơ chất lượng công trình

Web app lập hồ sơ quản lý chất lượng công trình xây dựng: biên bản nghiệm thu các loại, nhật ký thi công cọc khoan nhồi, danh mục hồ sơ, in hàng loạt.

- Đăng nhập từng người dùng, mỗi người một vai trò trong từng dự án (chủ đầu tư, TV QLDA, TV thiết kế, TV giám sát, nhà thầu, đơn vị thí nghiệm, chỉ xem).
- Tự động lưu lên đám mây (PostgreSQL) sau mỗi lần sửa; có kiểm tra xung đột khi hai người cùng sửa.
- 23 biểu mẫu lấy từ hai file mẫu (xem `data/bieu-mau-nghiem-thu.json`).
- Duyệt theo luồng: Nháp → Chờ duyệt → Đã duyệt (khóa). Công đoạn cọc sau chỉ duyệt khi công đoạn liền trước của cùng cọc đã duyệt.
- In hàng loạt: lọc theo biểu mẫu, trạng thái, ngày; bấm In tất cả, chọn Lưu thành PDF để có một file.

## Chạy thử trên máy

```bash
npm install
cp .env.example .env        # sửa ADMIN_PASSWORD; bỏ trống DATABASE_URL để dùng SQLite cục bộ
# trong .env đổi NODE_ENV=development khi chạy trên máy (production yêu cầu HTTPS)
npm start
```

Mở http://localhost:3000. Lần chạy đầu tạo tài khoản quản trị theo `ADMIN_EMAIL` / `ADMIN_PASSWORD`
(nếu chưa đặt mật khẩu, mật khẩu tạm in ra console).

## Đưa lên đám mây

1. Tạo CSDL PostgreSQL (Neon, Supabase, Render, Railway đều dùng được) và lấy chuỗi kết nối.
2. Tạo Web Service từ repo GitHub này (Render hoặc Railway): Build `npm install`, Start `npm start`. Có sẵn `Dockerfile`.
3. Đặt biến môi trường: `DATABASE_URL`, `JWT_SECRET` (chuỗi ngẫu nhiên dài), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `NODE_ENV=production`.
4. Đăng nhập bằng tài khoản quản trị, vào Người dùng để tạo tài khoản cho từng người, rồi thêm họ vào dự án (tab Thành viên).

Bảng dữ liệu tự tạo khi khởi động. Dữ liệu nằm trong PostgreSQL, không nằm trên đĩa máy chủ web, nên triển khai lại không mất hồ sơ.
Tải bản sao lưu JSON của một dự án ở tab Thông tin dự án.

## Cấu trúc

```
server/   index.js · routes.js (API) · auth.js (đăng nhập, phân quyền) · db.js (PostgreSQL hoặc SQLite)
public/   index.html · css/app.css · js/app.js (giao diện) · js/render.js (dựng biên bản để xem và in)
data/     bieu-mau-nghiem-thu.json  danh mục biểu mẫu, tiêu chuẩn, lỗi phát hiện trong file mẫu
test/     smoke.js  kiểm tra API (npm test)
```

## Thêm hoặc sửa biểu mẫu

Sửa `data/bieu-mau-nghiem-thu.json`: mỗi biểu mẫu khai báo trường, bảng, bên tham gia, người ký. Nhãn và kiểu ô nhập của trường nằm ở `FIELDS` trong `public/js/render.js`.

## Lưu ý

- Biên bản in ra dựng lại nội dung và thứ tự mục của file mẫu, chưa khớp từng pixel với file Word gốc.
- TN-CKN-01, 02, 03 (nén mẫu, siêu âm, sức chịu tải) mới có tên, chưa có thân biểu vì file mẫu không có.
- Tiêu chuẩn đánh dấu "chưa kiểm tra hiệu lực" cần đối chiếu trước khi in chính thức.
- Căn cứ pháp lý mặc định: Luật Xây dựng 135/2025/QH15, NĐ 207/2026/NĐ-CP. Điều khoản chi tiết từng biểu mẫu cần đối chiếu nguyên văn.
