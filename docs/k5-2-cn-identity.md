# K5.2 · Định danh và nguồn của từng phương án TQ

## Cách xử lý ở mục A

- Khi nhập, hệ thống đối chiếu các thẻ trên phiếu và tra kho sau 250 ms. Trùng tên là cảnh báo. Nếu tạo mới dù trùng tên với hồ sơ cũ, hồ sơ mới cần rà soát và không tự nhận trạng thái đã xác minh.
- Nếu mã doanh nghiệp đã tồn tại, sửa mã hoặc chọn **Liên kết đúng hồ sơ**. Thao tác này khôi phục tên và mã từ hồ sơ, điền các ô thông tin công ty còn thiếu, giữ giá, model, nguồn và tệp của thẻ đang nhập. Đúng định dạng 18 ký tự chỉ là một bước kiểm tra.
- Cho phép lưu nháp khi có xung đột. Khi tra kho lỗi, thử lại trước khi gửi. Vẫn áp dụng K5.1 cho hồ sơ cũ thiếu mã hoặc mã sai định dạng. Nhân viên TQ chưa được cấp quyền sửa mã trong kho qua chức năng gửi báo giá.
- Nhiều model cùng pháp nhân theo Q7 phải có model riêng cho từng thẻ. Với doanh nghiệp mới, liên kết các thẻ sau về thẻ đầu tiên. Khi gỡ thẻ đầu, cần kiểm tra lại liên kết.
- Chọn kênh thực tế của từng phương án. Chi tiết nguồn theo mẫu là ghi chú tùy chọn, có thể ghi URL cho 1688, Alibaba hoặc B2B, khu và sạp cho chợ, tên hội chợ và gian hàng cho sự kiện. Đổi kênh khi soạn giữ riêng từng ghi chú. Khi gửi chỉ ghi chi tiết của kênh đã chọn.
- Nguồn 1 yêu cầu tài khoản TTH hợp lệ. Liên hệ lại trực tiếp chỉ áp dụng với NCC đã lưu ngoài hệ thống. Không tự cộng lượt tìm mới cho nguồn đầu tiên hay kênh nội bộ.

## API và dữ liệu

- `GET /api/v1/staff/cn-sourcing/suppliers` nhận thêm `identityName`, `identityCode`. Tra theo tên hoặc mã, ưu tiên khớp mã trong tối đa 25 kết quả. Giữ phân quyền tra kho.
- `PATCH /api/v1/staff/cn-sourcing/:taskId/progress` lưu liên kết thẻ bằng `linkedUid`. Khi đọc lại, `task.draft.conflicts` cho biết cảnh báo tên, trùng mã kho và xung đột giữa các thẻ.
- `POST /api/v1/staff/cn-sourcing/:taskId/submit-results` kiểm tra lại trong giao dịch. Dùng `existingWarehouseSupplierId` cho hồ sơ kho, `linkedOption` cho thẻ mới trỏ đến chỉ số thẻ gốc phía trước, tính từ 0. Xung đột trả 409, không lưu dở dang.
- Migration bổ sung `20261226180000_k52_cn_identity` thêm hai cột nullable vào `warehouse_quote_histories`. `supplierModel` lưu model, `discoverySnapshot` lưu nguồn đầu tiên, tình trạng liên kết TTH và danh sách kênh đã tra tại lần gửi. `sourceChannel` và `sourceNote` lưu kênh và chi tiết lần này. Không suy diễn lại lịch sử cũ. Dữ liệu nguồn chỉ dùng nội bộ.

## Kiểm thử ngày 26/12/2026

- MySQL Docker riêng, áp dụng 75 migration từ đầu, tách Redis của Jest khỏi hàng đợi quét tệp của Chromium. Dùng Mailpit và tắt dịch vụ dịch ngoài. ESLint và TypeScript đạt.
- Jest đạt 31/31 ca trong 17 bộ. Đã thử mã trùng trong kho và cùng phiếu, tên không khớp, liên kết nhiều model, hoàn tác giao dịch lỗi, dữ liệu nháp, báo cáo theo nguồn, phân quyền và liên hệ lại.
- Vitest đạt 28/28 ca trong 5 bộ. Kiểm tra liên kết, giữ giá và địa chỉ đã nhập, khóa mã kho, cảnh báo cùng pháp nhân và gửi ba phương án.
- Playwright đạt 2/2 luồng Chromium trong e2e/k01-sourcing-baseline.spec.ts. Thử nhập mã của doanh nghiệp đã có, sửa mã, lưu nháp cùng ảnh và báo giá ở 360 px, mở lại, bàn giao về VN và xem phía khách.
- Khi chạy đồng thời với hàng đợi dùng chung, một lượt lưu nháp bị từ chối 422 khi tệp còn chờ quét. Lượt báo cáo trên DB tái sử dụng cũng đếm cả dữ liệu thử cũ. Đã chạy lại với dữ liệu và hàng đợi tách riêng, giữ nguyên kiểm tra tệp và tiêu chí báo cáo.
