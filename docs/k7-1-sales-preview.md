# K7.1 · Xem trước theo lựa chọn của Sales

Ngày 27/12/2026 · Nhánh `feat/k7-1-sales-preview`

## Đối chiếu trước khi gửi

Sales xem các vị trí theo thứ tự bàn giao đầu tiên của CN. Khi chọn 01, 03 và 05, bảng khách giữ đúng ba số này. Phần theo dõi nội bộ liệt kê cả các vị trí còn lại, lý do chờ và quyền từng tệp trước khi gửi. Phần này ẩn khi in. Sales có thể quay lại sửa, duyệt lại rồi xem trước.

Bảng khách dùng chung thành phần so sánh với màn hình của khách. Sales đối chiếu thông số, giá bán, tỷ giá ước tính, thành tiền, điều kiện và số thứ tự tệp. Mở tệp ở bước kiểm duyệt. Hai bản dành cho Sales đều ẩn thao tác chọn NCC và mở Deal Room.

## API nhân viên

- `POST /api/v1/staff/vn-intake/{requestId}/proposal-preview` nhận cùng dữ liệu với bước gửi (`reviewed: true` và `options`). Máy chủ kiểm tra quyền trên phiếu, bản duyệt, giá và quyền tệp. Kết quả gộp các vị trí đã gửi với lựa chọn mới. Xem trước không tạo phương án hay gửi thông báo.
- `GET /api/v1/staff/vn-intake/{requestId}/proposals` kiểm tra quyền nhân viên và trả bản khách đang thấy. Tệp đã thu hồi bị loại khỏi kết quả.
- Theo Q1, tên và địa chỉ chỉ xuất hiện khi người duyệt có quyền xem thông tin liên hệ và đã duyệt. Bản duyệt cũ thiếu dấu xác nhận này tiếp tục ẩn danh tính. Khách phải là chủ yêu cầu và chỉ thấy phương án đã gửi. Không chia sẻ liên hệ, giá vốn hay tên tệp gốc.
- Không thay đổi lược đồ DB. Sales có thể duyệt và xem trước vị trí mới sau đợt đầu. Gửi bổ sung thuộc K7.2.

## Kiểm thử trong Docker

- MySQL 8.4 riêng `k71-db/k71`, áp dụng 81 migration. Jest đạt 30/30 ca trong 12 bộ, gồm kiểm tra quyền trên phiếu, giữ vị trí qua nhiều đợt, chặn bản chưa duyệt, đối chiếu trước và sau gửi, thu hồi tệp.
- Vitest đạt 37/37 ca trong 10 bộ. ESLint trên mã thay đổi và TypeScript API, web đạt.
- Chromium 360 và 1280 px, kiểm tra thành phần với 5 vị trí ở cả hai chế độ. Ba cột 01, 03, 05 đúng thứ tự, lý do chờ chỉ ở nội bộ, không có thao tác của khách và trang không tràn ngang. Chưa chạy E2E toàn hệ thống.
