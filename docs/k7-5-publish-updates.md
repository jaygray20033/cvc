# K7.5 · Duyệt cập nhật và gửi riêng

Ngày 27/12/2026 · Nhánh `feat/k7-5-publish-updates`

## Thao tác của Sales

1. Mở hồ sơ NCC có cập nhật. Nếu thiếu thông tin, dùng **Yêu cầu TQ sửa**. Yêu cầu riêng chặn duyệt và gửi của NCC liên quan. Yêu cầu chung chặn cả phiếu.
2. Hoàn tất xét tệp và xác nhận bốn mục gồm hồ sơ công ty, sản phẩm, giá bán và bảo mật. **Duyệt cập nhật** chỉ lưu trạng thái chờ gửi. Khách tiếp tục thấy phương án cũ.
3. Có thể đóng rồi mở lại hồ sơ để xem bảng cũ và mới, tổng tiền theo lượng đã biết, các điều kiện, thông số và danh sách tệp cuối. Khi chưa xác định lượng, phần giá chỉ hiển thị đơn giá và tỷ giá. **Sửa và duyệt lại** tạo bản nháp mới, làm mất hiệu lực xác nhận cũ.
4. Chọn **Gửi riêng bản cập nhật**, kiểm tra mã NCC và bấm **Xác nhận gửi khách**. Hủy ở bước xác nhận giữ nguyên bản chờ gửi.

## API và dữ liệu

Các đường dẫn dưới đây dùng tiền tố `/api/v1/staff/vn-intake/{requestId}`. Sales phụ trách hoặc trưởng VN phải có quyền giá vốn.

- `GET /proposal-candidates` trả `updateReview.ready`, bản khách đã nhận, thông số bổ sung và nội dung chờ gửi. Mã phiên bản nằm ở `approval.token`.
- `POST /proposal-update-approvals` nhận dữ liệu như bước lưu nháp K7.4 kèm `checks` gồm `company`, `product`, `pricing`, `security` đều bằng `true`. Máy chủ kiểm tra nội dung và quyền tệp, ghi bản duyệt theo người thực hiện.
- `POST /proposal-updates` chỉ nhận `quoteId`, `token` của bản đã duyệt và `confirmed: true`. Máy chủ đọc lại giá, điều kiện và tệp từ bản duyệt. Gửi lại cùng phiên bản, đổi tệp, sửa nháp hoặc phát sinh yêu cầu bổ sung sẽ khiến lệnh cũ không còn hợp lệ.

Trong cùng giao dịch, hệ thống kiểm tra phiên bản, lưu phương án cũ ở trạng thái `SUPERSEDED`, cấp mã lưu trữ `old-<id>` để giải phóng mã vị trí duy nhất, rồi tạo phương án mới với ID mới và đúng mã NCC ban đầu. Bảng mới giữ nguyên các bản của NCC khác. ID cũ không thể dùng để chọn phương án. Thông báo `sourcing.proposals_published` gửi đúng chủ phiếu và nêu mã NCC thay đổi. Mốc SLA đầu tiên và dấu trễ được giữ nguyên. Không cần migration mới.

## Kiểm thử Docker

- MySQL 8.4 riêng `k75-db/k75` với 81 migration. Jest đạt 37/37 ca trong 17 bộ. Kiểm tra tệp chưa duyệt, quyền, hỏi lại TQ, sửa sau duyệt, xác nhận trùng đồng thời, thông báo, SLA, chọn phương án cũ và mới, giữ nguyên NCC còn lại.
- Vitest đạt 46/46 ca trong 13 bộ. Kiểm tra bốn mục xác nhận, sửa phải duyệt lại, đối chiếu tổng tiền, tệp và thao tác xác nhận riêng. ESLint trên mã thay đổi và TypeScript API, web đều đạt.
- Chromium 360 và 1280 px với phản hồi API giả lập. Kiểm tra bảng tổng hợp, tệp, hủy và xác nhận gửi. Trang không tràn ngang. Chưa chạy E2E toàn hệ thống.
