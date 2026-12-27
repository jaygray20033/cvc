# K8.1 · Khách xem đúng bảng đã công bố

Ngày 27/12/2026 · Nhánh `feat/k8-1-buyer-board`

## Tra cứu và quyền tệp

Thông báo `sourcing.proposals_published` và nút xem trong danh sách RFQ cùng mở `/app/buyer/rfqs/:id`. Mỗi lần vào trang, kể cả khi mở lại cùng phiếu, giao diện tải lại bảng và bỏ xác nhận cũ. Khi trở lại cửa sổ, bảng được kiểm tra lại. Mỗi cột hiển thị thời điểm công bố của NCC đó. Phiếu chưa xác định số lượng không tính tổng tiền. Sau khi đã chọn, bảng ẩn nút chọn.

Hai API giữ nguyên định dạng và dùng chung điều kiện kiểm tra chủ phiếu cùng danh sách phiên bản trong bảng BUYER mới nhất đã xác nhận.

- `GET /api/v1/sourcing-requests/:id/proposals` đọc trong một giao dịch, chỉ lấy phương án đã có thời điểm công bố, thuộc bảng và còn trạng thái PUBLISHED hoặc SELECTED. Tệp phải được duyệt cho đúng phiên bản, còn hiệu lực và không thuộc chứng từ nội bộ.
- `GET /api/v1/sourcing-requests/:id/proposals/:optionId/files/:fileId` kiểm tra cả khi cấp và khi dùng đường dẫn có thời hạn tối đa 300 giây. Đường dẫn cho bản đã thay không còn dùng được.

Phiếu cũ chưa có bảng phiên bản chỉ được đọc phương án đã công bố chưa gắn bản PUBLICATION. Không suy diễn quyền tải tệp từ dữ liệu cũ. Không cần migration mới.

## Kiểm thử

- MySQL 8.4 riêng `k81-db/k81` đã áp dụng 81 migration. Jest đạt 48/48 ca trong 19 bộ, gồm 10 ca H5.1 chạy lại riêng khi đã liên kết thư mục migration vào môi trường kiểm thử.
- Kiểm tra phương án ngoài bảng, bảng chưa xác nhận, khách khác, sai NCC, tệp nội bộ, tệp bị thu hồi và đường dẫn cũ. Đối chiếu bảng khách sau bàn giao TQ, lưu nháp, duyệt, hỏi lại và gửi bị từ chối. Chỉ khi gửi thành công mới thay NCC liên quan.
- Vitest đạt 49/49 ca trong 16 bộ. Kiểm tra điều hướng từ danh sách và thông báo trên cùng phiếu khi bộ nhớ đệm chưa hết hạn. TypeScript API, web và ESLint trên các tệp thay đổi đều đạt.
- Chromium 360 và 1280 px với API giả lập cho thành phần so sánh. Đối chiếu hai tổng tiền 10.500.000 và 12.600.000 VND, mở xác nhận NCC 02, không tràn ngang trang. Chưa chạy E2E toàn hệ thống.
