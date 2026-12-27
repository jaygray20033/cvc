# K7.2 · Gửi đợt đầu và gửi tiếp

Ngày 27/12/2026 · Nhánh `feat/k7-2-send-batches`

## Luồng Sales

1. Chọn từ 1 đến 10 phương án đã duyệt và chưa gửi. Bản đang chờ bổ sung hoặc chưa xử lý xong tệp không đủ điều kiện. Vướng mắc chung khóa cả phiếu.
2. Xem lại bảng gồm các phương án cũ và phần chọn thêm. Nút gửi thêm hiển thị số phương án mới. Nếu bản duyệt hoặc phiếu đã đổi, Sales cần xem trước lại.
3. Sau khi gửi, mở **Xem lại bảng đã gửi** rồi chọn một NCC hoặc **Tất cả phương án**. Sales chỉ xem, không có thao tác chọn NCC thay khách.

## Hợp đồng API

Đường dẫn gốc là `/api/v1/staff/vn-intake/{requestId}`. Cần triển khai web và API cùng phiên bản vì phản hồi xem trước đã đổi so với K7.1.

- `POST /proposal-preview` nhận `reviewed: true` và `options` chỉ gồm phần định gửi. Phản hồi là đối tượng `{ previewVersion, options }`. Danh sách trả về là toàn bộ bảng dự kiến, sắp theo vị trí CN bàn giao.
- `POST /proposals` nhận lại đúng dữ liệu đã gửi đến bước xem trước cùng `previewVersion`. Máy chủ kiểm tra quyền, khóa hàng phiếu, kiểm tra lại từng bản duyệt, tệp và nội dung. Mã phiên bản gắn với người thao tác, phiếu, thời điểm cập nhật, các bản duyệt và nội dung hiển thị. Thiếu mã hoặc dùng bản cũ trên dữ liệu hợp lệ trả HTTP 409. Kết quả thành công trả `{ count }` chỉ đếm phương án mới.
- `GET /proposals` trả bảng đã công bố theo quyền hiện tại. Từng NCC dùng cùng dữ liệu với bảng này.

Mỗi đợt tạo phiên bản bảng mới và giữ nguyên liên kết đến từng bản đã gửi ở vị trí cũ. Các bản cũ không phát sinh thêm bản công bố. Giao dịch ghi nhận đợt gửi và thông báo cho chủ phiếu. Khi khách đã chọn hoặc đã có Deal Room, hệ thống chặn gửi thêm. Mốc kết thúc SLA là lần gửi thành công đầu tiên, giữ cả dấu trễ. Không cần migration mới.

## Kiểm thử Docker

- MySQL 8.4 riêng `k72-db/k72` với 81 migration. Kịch bản K7.2 kiểm tra 01, 03, 05 → thêm 02 → thêm 04, hai xác nhận đồng thời, bản đã duyệt lại, gửi lặp và đổi lựa chọn sau xem trước. Xác nhận đúng 3 đợt, 5 bản công bố, 3 thông báo cho chủ phiếu và mốc SLA giữ nguyên. Khách chọn được NCC 01 từ đợt đầu.
- Chromium 360 và 1280 px với dữ liệu kiểm thử thành phần. Mở bảng năm cột, lần lượt xem riêng từng NCC, quay về bảng đầy đủ. Không tràn ngang trang và không có nút thao tác của khách trong bảng. Chưa chạy E2E toàn hệ thống.
- Jest đạt 44/44 ca trong 18 bộ (34 ca luồng gửi và hồi quy, 10 ca bổ sung cho kho NCC, báo cáo và Deal Room). Vitest đạt 38/38 ca trong 10 bộ, bao gồm xác nhận chỉ gửi phần mới. ESLint trên mã thay đổi và TypeScript API, web đều đạt.
