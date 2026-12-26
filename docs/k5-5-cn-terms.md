# K5.5 · Giao hàng và thanh toán sơ bộ

## Nhập điều kiện của từng nhà cung cấp

Chọn EXW, FOB, CIF, DDP, FCA hoặc DAP. Điền nơi giao hoặc cảng và thời gian sản xuất. Thời gian sản xuất giữ giới hạn hiện có từ 1 đến 365 ngày nguyên. Mỗi thẻ lưu điều kiện riêng. Khi chuyển hình thức thanh toán, giao diện giữ ghi chú và bỏ các trường riêng của hình thức trước.

| Hình thức | Dữ liệu bắt buộc | Ví dụ |
| --- | --- | --- |
| Thanh toán trước 100% | Chọn PREPAID | Trả đủ trước |
| Đặt cọc | DEPOSIT, depositPercent và balanceTiming | Cọc 35%, còn lại 65% sau khi kiểm hàng |
| Trả chậm | DEFERRED và creditDays nguyên dương | 30 ngày |
| Điều kiện khác | OTHER và description có nội dung | Chia ba đợt theo tiến độ |
| Chưa xác nhận | Chọn UNCONFIRMED | NCC chưa phản hồi về thanh toán |

Tỷ lệ đặt cọc lớn hơn 0 và nhỏ hơn 100. Web nhận dấu phẩy hoặc dấu chấm, tối đa 4 chữ số thập phân. Phần còn lại được tính chính xác từ tỷ lệ nhập. Có thể chọn trả trước khi xuất hàng, sau khi kiểm hàng, sau khi nhận hàng hoặc theo thỏa thuận.

Đây là thông tin chào hàng nội bộ. Hệ thống không tạo khoản thu, khoản chi, bút toán hoặc vận đơn. TQ xem lại trong báo giá đã gửi. Sales VN có quyền xem khi chọn phương án. Nơi giao, mô tả, ghi chú và hình thức thanh toán sơ bộ không tự đưa vào phương án gửi khách.

## API và lưu trữ

- `PATCH /api/v1/staff/cn-sourcing/:taskId/progress` nhận thêm `deliveryPlace` và `preliminaryPayment` không bắt buộc trong từng thẻ nháp. Có thể lưu tỷ lệ khi chưa chọn thời điểm, để mode rỗng hoặc để trống số ngày. Bản nháp lưu creditDays dạng chuỗi.
- `POST /api/v1/staff/cn-sourcing/:taskId/submit-results` yêu cầu `incoterms`, `deliveryPlace` tối đa 300 ký tự, `leadTimeDays` và `preliminaryPayment`. Mỗi hình thức có trường mode tương ứng bảng trên, cho phép note tối đa 500 ký tự. Mô tả tối đa 500 ký tự. creditDays là số nguyên dương an toàn. depositPercent là chuỗi dùng dấu chấm. balanceTiming nhận BEFORE_SHIPMENT, AFTER_INSPECTION, AFTER_RECEIPT hoặc AS_AGREED. API trả 400 nếu thiếu trường, sai giá trị hoặc lẫn dữ liệu của hình thức khác.
- Chi tiết nhiệm vụ TQ và `GET /api/v1/staff/vn-intake/:requestId/proposal-candidates` trả các điều kiện đã lưu cho người có quyền. Bỏ trống không tương đương với việc chủ động chọn Chưa xác nhận.
- Migration `20261227001000_k55_cn_terms` mở rộng enum incoterms trên warehouse_quote_histories và sourcing_option_proposals. Hai cột mới deliveryPlace và preliminaryPayment chỉ nằm trên lịch sử báo giá. Báo giá trước nâng cấp giữ giá trị null. Bản nháp cũ mở được và cần bổ sung trường bắt buộc trước khi gửi.

## Kiểm thử ngày 27/12/2026

- Đã chạy 78 migration trên MySQL 8.4 riêng k55 trong Docker. Kiểm tra trực tiếp hai enum và hai cột nullable mới. Prisma validate, build shared, typecheck API và web, ESLint trên các tệp TypeScript thay đổi đều đạt.
- Jest đạt 77/77 ca trong 21 bộ với RUN_DB_TESTS=1. Kiểm tra sáu Incoterms, năm hình thức, bốn thời điểm trả phần còn lại, giá trị biên, dữ liệu trộn và trường bỏ trống. Kiểm tra lưu nháp cọc 35% chưa có thời điểm, chặn gửi khi thiếu, nhận lại dữ liệu sau khi gửi, quyền của TQ, Sales VN và từ chối khách trên API nội bộ.
- Vitest đạt 16/16 ca trong 6 bộ. Gồm ba thẻ NCC, cọc 35% còn 65%, cọc 35,5% còn 64,5%, bỏ trống khác với chưa xác nhận và đổi hình thức không lẫn dữ liệu. Đã cập nhật đầu vào Playwright, chưa chạy E2E trình duyệt.
