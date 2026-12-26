# K5.10 · Gửi từng đợt về Việt Nam và tích lũy kho

## Thao tác

1. Nhân viên TQ chọn riêng từng phương án đủ điều kiện. Theo Q8, thiếu thông tin chung chặn cả phiếu, thiếu riêng chỉ chặn phương án liên quan.
2. Kiểm tra danh sách và số thứ tự thẻ trên bản xác nhận. Hủy để chọn lại hoặc xác nhận gửi đúng các thẻ này.
3. Ví dụ, gửi 3 trong 5 thẻ thì VN nhận 3 phương án. TQ thấy nhãn đã gửi và thời điểm gửi, có thể mở lại 2 thẻ nháp để bổ sung. Gửi hết thẻ còn lại mới hoàn thành công việc.
4. VN xem model, vị trí và ghi chú theo từng đợt. Nếu VN đã gửi đề xuất cho khách, đợt đến sau chỉ bổ sung dữ liệu nội bộ để VN xem. Đề xuất khách đã nhận giữ nguyên.

## Hợp đồng API

- POST /api/v1/staff/cn-sourcing/:taskId/submit-results nhận expectedVersion và options chỉ gồm các phương án đã xác nhận. Nếu còn thẻ, gửi thêm remainingDraft gồm active và cards theo cấu trúc nháp K4.6. Bỏ qua remainingDraft đồng nghĩa kết thúc công việc.
- API kiểm tra phiên bản và người phụ trách trong giao dịch ghi kho, lịch sử giá, thành viên đợt và nháp còn lại. Hai lần xác nhận cùng phiên bản chỉ thành công một lần. Khi nhận HTTP 409 do phiên bản cũ, tải lại phiếu trước khi tiếp tục. Tệp nháp không hợp lệ khiến cả giao dịch bị hủy.
- Theo Q7, tối đa 10 phương án trên phiếu tính cả nháp còn lại, tối đa 10 bậc giá mỗi phương án. Có thể gửi nhiều model của cùng pháp nhân. Mỗi báo giá lưu nguồn, người tìm và thời điểm. Hệ thống dùng lại hồ sơ nhà máy cho model khác, không tạo tài khoản cho nhà cung cấp ngoài hệ thống.
- GET /api/v1/staff/vn-intake/:requestId/proposal-candidates trả model và batch gồm id, revision, position và handoffNotes theo quyền truy cập. Ghi chú được lưu theo đợt. API khách chỉ trả đề xuất đã công bố.
- Dùng các bảng hiện có, không thêm migration hay biến môi trường.

## Kiểm thử Docker

Đạt 98/98 ca API và nghiệp vụ (28 bộ Jest), 62/62 ca giao diện (13 bộ Vitest). ESLint, Prettier, typecheck API và web, build gói dùng chung đều đạt.

- MySQL 8.4 riêng k510 đã áp dụng 80 migration. Test tích hợp K5.10 chạy cả hai trường hợp VN có và chưa công bố đề xuất giữa hai đợt. Kiểm tra gửi đồng thời, phục hồi nháp, chống trùng model, giới hạn phương án, lịch sử và quyền xem của khách.
- Test giao diện kiểm tra chọn thẻ, xem lại, hủy, gửi 3/5, tiếp tục sửa nháp và hiển thị ghi chú ở VN.
- Đã cập nhật kịch bản Playwright cho bước chọn và xác nhận. Chưa chạy E2E Playwright trong đợt này.
