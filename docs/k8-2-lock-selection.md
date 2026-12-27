# K8.2 · Chọn phương án và mở Deal Room

Ngày 27/12/2026 · Nhánh `feat/k8-2-lock-selection`

## Xác nhận phiên bản

Mỗi cột của `GET /api/v1/sourcing-requests/:id/proposals` có cùng `boardVersion` trên bảng đã xác nhận. Khi chọn, giao diện hiển thị tên NCC, số bảng, đơn giá và tổng tiền nếu biết số lượng. Giao diện giữ số bảng tại lúc mở xác nhận. Nếu nhận bảng mới, khách phải xem và chọn lại, kể cả khi chỉ NCC khác thay đổi.

`POST /api/v1/sourcing-requests/:id/proposals/:proposalId/select` nhận JSON `{"boardVersion": 3}` với số bảng lấy từ lần xem. Máy chủ từ chối trường thừa và phiên bản sai kiểu. Thiếu phiên bản trên phiếu đã có bảng hoặc gửi phiên bản cũ trả HTTP 409 với mã `SOURCING_VERSION_CONFLICT`. Giao diện đóng xác nhận và tải lại bảng. Chỉ phiếu cũ chưa có phiên bản mới hỗ trợ bỏ qua trường này.

## Khóa lựa chọn

Chọn và công bố cùng khóa hàng phiếu tiếp nhận trước khi ghi. Giao dịch chọn kiểm tra chủ phiếu, trạng thái, thời hạn, phiên bản bảng, phương án thuộc đợt BUYER đã xác nhận, đơn giá VND và yêu cầu bổ sung. Đơn dùng giá Decimal của phiên bản PUBLICATION. Giữ quy tắc số lượng hiện có và quyền của Sales phụ trách. Không cần migration mới.

Chọn lại cùng phương án và phiên bản đã thành công trả về cùng `orderId` và `dealRoomId`. Không tạo thêm lời mời cho NCC có tài khoản. NCC khách mời tiếp tục dùng lời mời của Sales. Tin nhắn không cập nhật giá đã chốt.

## Kiểm thử Docker

- MySQL 8.4 riêng `k82-db/k82`, 81 migration. Jest đạt 54/54 ca trong 21 bộ. Kiểm tra hai yêu cầu chọn đồng thời, chọn đua với gửi bảng mới, chọn từ bảng cũ dù ID NCC còn nguyên, gửi lại sau khi chọn, chặn công bố sau khi khóa, phân quyền Sales, NCC có tài khoản và khách mời. Kiểm tra giá trị đơn sau chat.
- Vitest đạt 50/50 ca trong 16 bộ. ESLint các tệp thay đổi và TypeScript API, web đạt. OpenAPI và kiểu API phía web đã cập nhật.
- Chromium 360 và 1280 px với API giả lập. Chọn NCC 02 trên bảng 1, nhận 409, xem lại tổng 12.600.000 VND và xác nhận bảng 2. Kiểm tra đúng hai lượt gửi và không tràn ngang trang.
- Đã cập nhật bước chọn và gửi lại của kịch bản J7.1. Chưa chạy toàn bộ E2E J7.1 với các bước nghiệp vụ khác. Phần hồi quy ở đây dùng API thật với MySQL riêng và kiểm thử giao diện tách biệt.
