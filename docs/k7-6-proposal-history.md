# K7.6 · Tra cứu lịch sử gửi khách

Ngày 27/12/2026 · Nhánh `feat/k7-6-proposal-history`

## Tra cứu

Trong khu vực phương án của phiếu đã gửi, chọn **Lịch sử gửi khách**. Chọn số bảng theo thời điểm và người gửi. Mỗi NCC có số phiên bản riêng. Mở **Xem bản đã gửi** để đọc lại giá, tỷ giá, tổng tiền khi có số lượng, thông số, điều kiện, ghi chú và tên tệp. NCC được giữ lại từ bảng trước không bị tính thêm phiên bản.

## API và dữ liệu

`GET /api/v1/staff/vn-intake/{requestId}/proposal-history` yêu cầu quyền giá vốn và quyền xem phiếu của Sales phụ trách hoặc trưởng VN. API trả về các bảng đã xác nhận trong `boards` và các bản đã gửi trong `versions`. Mỗi bảng tham chiếu phiên bản theo ID và mã vị trí NCC. Chỉ tải khi mở lịch sử. Không trả đường dẫn tải tệp, bản nháp hoặc giá vốn.

Dùng lại SourcingBatch, SourcingBatchMember và SourcingRevision. Không cần migration. Giá trị trước và sau được đối chiếu theo từng NCC từ dữ liệu đã lưu tại lần gửi. Lý do cập nhật lấy từ lần bàn giao TQ tương ứng. Lần gửi đầu được ghi nhãn riêng. Tệp thay mới được liên kết qua ID kể cả khi trùng tên. Với dữ liệu cũ thiếu liên kết thay thế, lịch sử hiển thị tệp bỏ và tệp thêm riêng. Nếu hồ sơ cũ không lưu tên, hiển thị ID tệp.

## Kiểm thử Docker

- MySQL 8.4 riêng `k76-db/k76`, áp dụng 81 migration. Jest đạt 38/38 ca trong 18 bộ. Ca tích hợp gửi hai NCC, đổi giá NCC 01 từ 15 lên 18 CNY rồi đổi MOQ từ 1 lên 10. Ba bảng giữ bốn phiên bản, NCC 02 giữ nguyên ID và nội dung. Bản chờ gửi không xuất hiện. Khách và Sales khác bị từ chối.
- Kiểm thử đơn vị đối chiếu tệp thêm, bỏ và thay cùng tên qua nhiều lần bàn giao.
- Vitest đạt 47/47 ca trong 14 bộ. Chromium 360 và 1280 px trên thành phần với API giả lập đã mở lại ba bảng, kiểm tra MOQ, thay tệp trùng tên và chi tiết bản đầu, không tràn ngang. Chưa chạy E2E toàn hệ thống hoặc toàn bộ AT13.
- ESLint trên mã thay đổi và TypeScript API, web đạt. Đã cập nhật OpenAPI và kiểu API phía web.
